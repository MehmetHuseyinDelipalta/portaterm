// src/vault/readers/codexMessage.test.ts — which `event_msg` payloads are
// messages, in either rollout format, and what text they carry.

import { describe, expect, it } from "vitest";
import { codexEventMessage } from "./codexMessage";

const completed = (item: Record<string, unknown>) => ({ type: "item_completed", item });

describe("codexEventMessage", () => {
  it("reads the legacy user_message and agent_message payloads", () => {
    expect(codexEventMessage({ type: "user_message", message: "hi" })).toEqual({ role: "user", text: "hi" });
    expect(codexEventMessage({ type: "agent_message", message: "done" })).toEqual({ role: "assistant", text: "done" });
    expect(codexEventMessage({ type: "agent_message", message: "" })).toBeUndefined();
  });

  it("joins a turn item's text parts with nothing between them, as codex does", () => {
    const item = {
      type: "AgentMessage",
      content: [
        { type: "Text", text: "first" },
        { type: "Text", text: "second" },
      ],
    };
    expect(codexEventMessage(completed(item))).toEqual({ role: "assistant", text: "firstsecond" });
  });

  it("takes only text parts, whatever else a part carries", () => {
    const item = {
      type: "UserMessage",
      content: [
        { type: "mention", text: "@file", path: "/w/a.ts" },
        { type: "text", text: "look at it" },
      ],
    };
    expect(codexEventMessage(completed(item))).toEqual({ role: "user", text: "look at it" });
  });

  it("is no message for a turn item of another kind, even one carrying text", () => {
    const reasoning = { type: "Reasoning", content: [{ type: "text", text: "thinking" }] };
    expect(codexEventMessage(completed(reasoning))).toBeUndefined();
  });

  it("is no message for a turn item that only started", () => {
    const item = { type: "UserMessage", content: [{ type: "text", text: "in flight" }] };
    expect(codexEventMessage({ type: "item_started", item })).toBeUndefined();
  });

  it("is no message, and does not throw, for a turn item without content", () => {
    expect(codexEventMessage(completed({ type: "UserMessage" }))).toBeUndefined();
    expect(codexEventMessage(completed({ type: "AgentMessage", content: "not a list" }))).toBeUndefined();
    expect(codexEventMessage({ type: "item_completed" })).toBeUndefined();
  });
});
