// src/webview/vault/agentAccents.test.ts — every Vault agent is told apart by
// its own icon and its own accent everywhere the panel colours it.
//
// types.ts lists the accent CSS as the one step of adding an agent no type can
// check; this is that check.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { VAULT_AGENT_IDS } from "../../vault/types";
import { getAgentIcon } from "./agentIcons";

const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "vaultPanel.css"), "utf8");

/** The declarations of the first rule whose selector list is exactly `selector`. */
function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
}

describe("agent identity in the Vault", () => {
  it("gives every agent an icon of its own", () => {
    const svgs = VAULT_AGENT_IDS.map((id) => getAgentIcon(id)?.svg);
    expect(svgs.every((svg) => typeof svg === "string" && svg.length > 0)).toBe(true);
    expect(new Set(svgs).size).toBe(VAULT_AGENT_IDS.length);
  });

  it.each(VAULT_AGENT_IDS)("colours %s's badge, row dot and preview with its own accent", (id) => {
    const accent = getAgentIcon(id)?.accent;
    expect(accent).toBe(id);
    expect(css).toMatch(new RegExp(`--vault-accent-${id}:\\s*oklch\\(`));
    expect(rule(`.vault-badge--${id}`)).toContain(`--_accent: var(--vault-accent-${id})`);
    expect(rule(`.vault-row-dot--${id}`)).toContain(`background: var(--vault-accent-${id})`);
    expect(rule(`.vault-preview--${id}`)).toContain(`--vault-user-accent: var(--vault-accent-${id})`);
  });
});
