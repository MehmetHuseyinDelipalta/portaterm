// src/vault/readers/antigravityText.test.ts — the prompt inside an Antigravity
// USER_INPUT, which the preview, the list title and the Continue handoff share.

import { describe, expect, it } from "vitest";
import { cleanAntigravityUserText } from "./antigravityText";

describe("cleanAntigravityUserText", () => {
  it("takes the rest of the text when a USER_REQUEST is never closed", () => {
    expect(cleanAntigravityUserText("<USER_REQUEST>  fix the reader")).toBe("fix the reader");
  });

  it("strips every closed envelope block, wherever it sits", () => {
    expect(
      cleanAntigravityUserText(
        "<SYSTEM_MESSAGE>a</SYSTEM_MESSAGE>port <ADDITIONAL_METADATA>b</ADDITIONAL_METADATA>it<ADDITIONAL_METADATA>c</ADDITIONAL_METADATA>",
      ),
    ).toBe("port it");
  });

  it("keeps an envelope tag that is never closed, as written", () => {
    expect(cleanAntigravityUserText("port it <ADDITIONAL_METADATA>dangling text")).toBe(
      "port it <ADDITIONAL_METADATA>dangling text",
    );
  });

  it("has no prompt when only envelope is left", () => {
    expect(cleanAntigravityUserText("<USER_REQUEST>   </USER_REQUEST>")).toBeUndefined();
    expect(cleanAntigravityUserText("<USER_SETTINGS_CHANGE>x</USER_SETTINGS_CHANGE>  ")).toBeUndefined();
  });
});
