// src/webview/terminal/osc52.test.ts — which OSC 52 payloads become a copy.

import { describe, expect, it, vi } from "vitest";
import { OSC52_MAX_TEXT_LENGTH } from "../../types/messages";
import { decodeOsc52Write, registerOsc52Copy } from "./osc52";

const b64 = (text: string): string => Buffer.from(text, "utf8").toString("base64");

describe("decodeOsc52Write", () => {
  it("decodes the clipboard write zellij sends", () => {
    expect(decodeOsc52Write(`c;${b64("hello zellij")}`)).toBe("hello zellij");
  });

  it("decodes UTF-8 text, not Latin-1", () => {
    expect(decodeOsc52Write(`c;${b64("çğüşöı → 日本 🙂")}`)).toBe("çğüşöı → 日本 🙂");
  });

  it("keeps newlines and tabs of a multi-line selection", () => {
    expect(decodeOsc52Write(`c;${b64("a\tb\nc\r\n")}`)).toBe("a\tb\nc\r\n");
  });

  it.each(["", "p", "s", "q", "0", "7", "pc", "c01"])("accepts the selection targets %j", (targets) => {
    expect(decodeOsc52Write(`${targets};${b64("x")}`)).toBe("x");
  });

  it.each(["x", "c8", "C", "c d", "c\x1b"])("refuses unknown selection targets %j", (targets) => {
    expect(decodeOsc52Write(`${targets};${b64("x")}`)).toBeUndefined();
  });

  it("refuses a clipboard query, which would read the user's clipboard", () => {
    expect(decodeOsc52Write("c;?")).toBeUndefined();
  });

  it("ignores a clear (empty payload) instead of wiping the clipboard", () => {
    expect(decodeOsc52Write("c;")).toBeUndefined();
  });

  it("refuses padding with no data", () => {
    expect(decodeOsc52Write("c;==")).toBeUndefined();
  });

  it("refuses a payload with no separator", () => {
    // "000" would pass as targets and "0000" as base64 if the string were split anyway.
    expect(decodeOsc52Write("0000")).toBeUndefined();
  });

  it("splits at the first separator only", () => {
    expect(decodeOsc52Write(`c;${b64("x")};`)).toBeUndefined();
  });

  it.each(["aGk*", "aGk=\n", "a", "aGVsbG8=x", "aGVsbG8==="])("refuses malformed base64 %j", (payload) => {
    expect(decodeOsc52Write(`c;${payload}`)).toBeUndefined();
  });

  it("accepts base64 without padding", () => {
    expect(decodeOsc52Write("c;aGk")).toBe("hi");
  });

  it("accepts a write of exactly the size cap", () => {
    const text = "a".repeat(OSC52_MAX_TEXT_LENGTH);
    expect(decodeOsc52Write(`c;${b64(text)}`)).toBe(text);
  });

  it.each([1, 2, 3])("refuses a write %i byte(s) over the size cap rather than copy part of it", (over) => {
    const text = "a".repeat(OSC52_MAX_TEXT_LENGTH + over);
    expect(decodeOsc52Write(`c;${b64(text)}`)).toBeUndefined();
  });

  it("refuses an oversized payload before decoding it", () => {
    const atob = vi.spyOn(globalThis, "atob");
    const text = "a".repeat(OSC52_MAX_TEXT_LENGTH + 3);
    expect(decodeOsc52Write(`c;${b64(text)}`)).toBeUndefined();
    expect(atob).not.toHaveBeenCalled();
    atob.mockRestore();
  });

  it("counts the cap in bytes, so multi-byte text fits fewer characters", () => {
    const text = "ç".repeat(OSC52_MAX_TEXT_LENGTH / 2 + 1);
    expect(decodeOsc52Write(`c;${b64(text)}`)).toBeUndefined();
  });
});

describe("registerOsc52Copy", () => {
  function setup() {
    let handler: ((data: string) => boolean | Promise<boolean>) | undefined;
    const disposable = { dispose: vi.fn() };
    const registerOscHandler = vi.fn((ident: number, cb: (data: string) => boolean | Promise<boolean>) => {
      expect(ident).toBe(52);
      handler = cb;
      return disposable;
    });
    const onCopy = vi.fn();
    const returned = registerOsc52Copy({ parser: { registerOscHandler } } as never, onCopy);
    return { handler: handler!, onCopy, returned, disposable, registerOscHandler };
  }

  it("registers one handler for OSC 52 and returns its disposable", () => {
    const { registerOscHandler, returned, disposable } = setup();
    expect(registerOscHandler).toHaveBeenCalledTimes(1);
    expect(returned).toBe(disposable);
  });

  it("hands a write to onCopy and consumes it", () => {
    const { handler, onCopy } = setup();
    expect(handler(`c;${b64("copied")}`)).toBe(true);
    expect(onCopy).toHaveBeenCalledWith("copied");
  });

  it("consumes a query without calling onCopy", () => {
    const { handler, onCopy } = setup();
    expect(handler("c;?")).toBe(true);
    expect(onCopy).not.toHaveBeenCalled();
  });
});
