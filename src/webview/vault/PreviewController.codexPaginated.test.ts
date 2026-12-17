// @vitest-environment jsdom
// Continuing a Codex thread from codex-cli 0.153 or later from the Vault preview.
// Those rollouts record messages as `item_completed` turn items instead of
// `user_message`, so the Continue dialog's editor must still fill from the
// stored record the host hands back, and a record that is not a user turn must
// leave it empty.

import { afterEach, describe, expect, it, vi } from "vitest";
import type { VaultSessionEntry } from "../../vault/types";
import type { ForkPoint } from "./forkPoint";
import { PreviewController } from "./PreviewController";

afterEach(() => {
  document.body.replaceChildren();
});

const entry: VaultSessionEntry = {
  id: "codex:t1",
  agent: "codex",
  sessionId: "t1",
  title: "port the reader",
  cwd: "/work/proj",
  modified: 1,
  flags: {},
  canResume: true,
};

const itemRecord = (type: "UserMessage" | "AgentMessage", text: string) =>
  JSON.stringify({
    type: "event_msg",
    payload: {
      type: "item_completed",
      item: { type, content: [{ type: type === "UserMessage" ? "text" : "Text", text }] },
    },
  });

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
  const fork: ForkPoint = { anchorRef: "#4", anchorText: "ported", seedRef: "#2", seedText: "port the…" };
  (ctl as unknown as { continueFromMessage(id: string, f: ForkPoint): void }).continueFromMessage(entry.id, fork);
  ctl.handleMessageRecordResponse({
    type: "vaultMessageRecordResponse",
    entryId: entry.id,
    msgRef: "#2",
    record,
  } as never);
  const instruction = () => document.querySelector<HTMLTextAreaElement>(".vault-continue-instruction");
  return { posted, instruction };
}

describe("continuing a paginated Codex thread from the Vault preview", () => {
  it("fills the editor with the whole stored user turn", async () => {
    const { posted, instruction } = continueFrom(itemRecord("UserMessage", "port the reader, all of it"));
    expect(posted).toContainEqual({ type: "requestVaultMessageRecord", entryId: "codex:t1", msgRef: "#2" });
    await vi.waitFor(() => expect(instruction()?.value).toBe("port the reader, all of it"));
  });

  it("leaves the editor empty when the record is not a user turn", async () => {
    const { instruction } = continueFrom(itemRecord("AgentMessage", "ported"));
    await vi.waitFor(() => expect(document.querySelector(".vault-continue")).not.toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    expect(instruction()?.value).toBe("");
  });
});
