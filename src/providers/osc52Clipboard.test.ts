// src/providers/osc52Clipboard.test.ts — the host's checks before an OSC 52 copy reaches the clipboard.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { OSC52_MAX_TEXT_LENGTH } from "../types/messages";
import { handleOsc52Copy, OSC52_WRITE_SETTING } from "./osc52Clipboard";

const mock = vscode as unknown as {
  env: { clipboard?: { writeText: (text: string) => Promise<void> } };
  __setConfigValues(values: Record<string, unknown>): void;
  __resetAll(): void;
};

function deps(enabled = true) {
  return { isEnabled: vi.fn(() => enabled), writeText: vi.fn(async (_text: string) => {}) };
}

describe("handleOsc52Copy", () => {
  it("writes the text when the setting allows it", async () => {
    const d = deps();
    await expect(handleOsc52Copy({ text: "hello" }, d)).resolves.toBe(true);
    expect(d.writeText).toHaveBeenCalledWith("hello");
  });

  it("writes nothing when the setting is off", async () => {
    const d = deps(false);
    await expect(handleOsc52Copy({ text: "hello" }, d)).resolves.toBe(false);
    expect(d.writeText).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", {}],
    ["not a string", { text: 42 }],
    ["empty", { text: "" }],
    ["over the cap", { text: "a".repeat(OSC52_MAX_TEXT_LENGTH + 1) }],
  ])("refuses a text that is %s", async (_label, message) => {
    const d = deps();
    await expect(handleOsc52Copy(message, d)).resolves.toBe(false);
    expect(d.writeText).not.toHaveBeenCalled();
  });

  it("accepts a text of exactly the cap", async () => {
    const d = deps();
    await expect(handleOsc52Copy({ text: "a".repeat(OSC52_MAX_TEXT_LENGTH) }, d)).resolves.toBe(true);
  });

  it("reports a failed write instead of throwing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = { isEnabled: () => true, writeText: vi.fn(async () => Promise.reject(new Error("denied"))) };
    await expect(handleOsc52Copy({ text: "x" }, d)).resolves.toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("handleOsc52Copy with the VS Code defaults", () => {
  let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;

  beforeEach(() => {
    mock.__resetAll();
    writeText = vi.fn(async (_text: string) => {});
    mock.env.clipboard = { writeText };
  });

  afterEach(() => {
    delete mock.env.clipboard;
    mock.__resetAll();
  });

  it("names the setting it reads", () => {
    expect(OSC52_WRITE_SETTING).toBe("clipboard.osc52Write");
  });

  it("writes through the VS Code clipboard when the setting is unset", async () => {
    await expect(handleOsc52Copy({ text: "default on" })).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("default on");
  });

  it("writes when portaterm.clipboard.osc52Write is true", async () => {
    mock.__setConfigValues({ "portaterm.clipboard.osc52Write": true });
    await expect(handleOsc52Copy({ text: "on" })).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("on");
  });

  it("does not write when portaterm.clipboard.osc52Write is false", async () => {
    mock.__setConfigValues({ "portaterm.clipboard.osc52Write": false });
    await expect(handleOsc52Copy({ text: "off" })).resolves.toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });
});
