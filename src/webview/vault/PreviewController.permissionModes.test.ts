// @vitest-environment jsdom
// The Vault preview's Continue dialog for a Claude session running in `auto` or
// `dontAsk`. The choices are the list the host would send (the registry run
// through detectLaunchTargets), so a mode missing from the registry shows here
// as the dialog falling back to "Ask for permission".

import { afterEach, describe, expect, it, vi } from "vitest";
import { detectLaunchTargets } from "../../vault/registry";
import type { VaultLaunchTarget, VaultSessionEntry } from "../../vault/types";
import type { ForkPoint } from "./forkPoint";
import { PreviewController } from "./PreviewController";

afterEach(() => {
  document.body.replaceChildren();
});

/** What the host answers `requestVaultLaunchTargets` with when only Claude is installed. */
async function hostTargets(): Promise<VaultLaunchTarget[]> {
  const exec = vi.fn(async (file: string) => {
    if (file !== "claude") {
      throw new Error("command not found");
    }
    return { stdout: "2.1.352 (Claude Code)", stderr: "" };
  });
  return detectLaunchTargets("continue", { exec });
}

function claudeEntry(permissionMode: string): VaultSessionEntry {
  return {
    id: "claude:s1",
    agent: "claude",
    sessionId: "s1",
    title: "ship the reader",
    cwd: "/work/proj",
    modified: 1,
    flags: { permissionMode },
    canResume: true,
  };
}

async function openContinue(permissionMode: string) {
  const posted: Array<{ type?: string; [key: string]: unknown }> = [];
  const ctl = new PreviewController({
    postMessage: (m) => {
      posted.push(m as never);
    },
    isContextMenuOpen: () => false,
    closeContextMenu: () => {},
    getActiveRow: () => null,
    syncHighlight: () => {},
  });
  const entry = claudeEntry(permissionMode);
  ctl.open(entry);
  const fork: ForkPoint = { anchorRef: "a-1", anchorText: "Done." };
  (ctl as unknown as { continueFromMessage(id: string, f: ForkPoint): void }).continueFromMessage(entry.id, fork);

  await vi.waitFor(() => expect(posted.some((m) => m.type === "requestVaultLaunchTargets")).toBe(true));
  ctl.handleLaunchTargets({ type: "vaultLaunchTargets", targets: await hostTargets() } as never);
  const select = () => document.querySelector<HTMLSelectElement>('select[data-field="permission"]');
  await vi.waitFor(() => expect(select()?.options.length).toBeGreaterThan(0));
  return { posted, select: select() as HTMLSelectElement };
}

describe("continuing a Claude session from the Vault preview", () => {
  it.each([
    ["auto", "Auto (safe actions without asking)"],
    ["dontAsk", "Don't ask (deny unapproved tools)"],
  ])("preselects the %s mode the session was running in", async (mode, label) => {
    const { select } = await openContinue(mode);
    expect(select.value).toBe(mode);
    expect(select.selectedOptions[0]?.textContent).toBe(label);
  });

  it("offers every mode the CLI accepts, auto and dontAsk among them", async () => {
    const { select } = await openContinue("default");
    expect([...select.options].map((o) => o.value)).toEqual([
      "default",
      "plan",
      "acceptEdits",
      "auto",
      "dontAsk",
      "bypassPermissions",
    ]);
  });

  it("sends the preselected auto mode with the confirmed continue", async () => {
    const { posted } = await openContinue("auto");
    const instruction = document.querySelector<HTMLTextAreaElement>(".vault-continue-instruction");
    if (!instruction) {
      throw new Error("no instruction editor");
    }
    instruction.value = "carry on";
    instruction.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector<HTMLButtonElement>('[data-action="start"]')?.click();

    expect(posted.find((m) => m.type === "vaultContinueSession")).toMatchObject({
      entryId: "claude:s1",
      agent: "claude",
      permissionChoiceId: "auto",
      instruction: "carry on",
    });
  });
});
