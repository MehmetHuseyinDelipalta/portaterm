// @vitest-environment jsdom
// Continuing an Antigravity conversation from the Vault preview. Its transcript
// lines are addressed by line number and a prompt is wrapped in Antigravity's
// own envelope, so the Continue dialog's editor must fill with the prompt the
// preview showed, not the envelope, and not be emptied.

import { afterEach, describe, expect, it, vi } from "vitest";
import type { VaultSessionEntry } from "../../vault/types";
import type { ForkPoint } from "./forkPoint";
import { PreviewController } from "./PreviewController";

afterEach(() => {
  document.body.replaceChildren();
});

const entry: VaultSessionEntry = {
  id: "antigravity:c1",
  agent: "antigravity",
  sessionId: "c1",
  title: "port the reader",
  cwd: "/work/proj",
  modified: 1,
  flags: {},
  source: "cli",
  canResume: true,
};

function continueFrom(record: string) {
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
  ctl.open(entry);
  const fork: ForkPoint = { anchorRef: "2", anchorText: "ported", seedRef: "3", seedText: "now the…" };
  (ctl as unknown as { continueFromMessage(id: string, f: ForkPoint): void }).continueFromMessage(entry.id, fork);
  ctl.handleMessageRecordResponse({
    type: "vaultMessageRecordResponse",
    entryId: entry.id,
    msgRef: "3",
    record,
  } as never);
  const instruction = () => document.querySelector<HTMLTextAreaElement>(".vault-continue-instruction");
  return { posted, instruction };
}

describe("continuing an Antigravity conversation from the Vault preview", () => {
  it("fills the editor with the stored prompt, without its envelope", async () => {
    const { posted, instruction } = continueFrom(
      JSON.stringify({
        type: "USER_INPUT",
        content:
          "<USER_REQUEST>\nnow the writer, all of it\n</USER_REQUEST>\n<ADDITIONAL_METADATA>local time</ADDITIONAL_METADATA>",
      }),
    );
    expect(posted).toContainEqual({ type: "requestVaultMessageRecord", entryId: "antigravity:c1", msgRef: "3" });
    await vi.waitFor(() => expect(instruction()?.value).toBe("now the writer, all of it"));
  });

  it("leaves the editor empty when the line is not a user turn", async () => {
    const { instruction } = continueFrom(JSON.stringify({ type: "PLANNER_RESPONSE", content: "ported" }));
    await vi.waitFor(() => expect(document.querySelector(".vault-continue")).not.toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    expect(instruction()?.value).toBe("");
  });
});
