// @vitest-environment jsdom
// src/webview/terminal/TerminalCompositionTracker.test.ts — a terminal's IME
// composition holds the shortcuts off only while it is really running: it ends
// on compositionend, on its input's blur, on a hidden view, or after 30s idle.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TERMINAL_COMPOSITION_INACTIVITY_MS, TerminalCompositionTracker } from "./TerminalCompositionTracker";

let tracker: TerminalCompositionTracker;
let uninstall: () => void;
let hidden = false;

function xtermInput(): HTMLTextAreaElement {
  const textarea = document.createElement("textarea");
  textarea.className = "xterm-helper-textarea";
  document.body.appendChild(textarea);
  return textarea;
}

function fire(target: EventTarget, type: string): void {
  const event =
    type === "blur" ? new FocusEvent("blur") : new CompositionEvent(type, { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = "";
  hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  tracker = new TerminalCompositionTracker();
  uninstall = tracker.install(document);
});

afterEach(() => {
  uninstall();
  vi.useRealTimers();
});

describe("TerminalCompositionTracker", () => {
  it("is active from a terminal's compositionstart to its compositionend", () => {
    const input = xtermInput();
    expect(tracker.active).toBe(false);
    fire(input, "compositionstart");
    expect(tracker.active).toBe(true);
    fire(input, "compositionend");
    expect(tracker.active).toBe(false);
  });

  it("ignores a composition in any other field", () => {
    const rename = document.createElement("input");
    document.body.appendChild(rename);
    fire(rename, "compositionstart");
    expect(tracker.active).toBe(false);
  });

  it("ignores a composition started on the document itself", () => {
    fire(document, "compositionstart");
    expect(tracker.active).toBe(false);
  });

  it("is abandoned when the composing input loses focus", () => {
    const input = xtermInput();
    fire(input, "compositionstart");
    fire(input, "blur");
    expect(tracker.active).toBe(false);
  });

  it("keeps going when something other than the composing input loses focus or ends a composition", () => {
    const input = xtermInput();
    const other = xtermInput();
    fire(input, "compositionstart");
    fire(other, "blur");
    fire(other, "compositionend");
    expect(tracker.active).toBe(true);
  });

  it("is abandoned when the view is hidden, and not when it is shown", () => {
    const input = xtermInput();
    fire(input, "compositionstart");
    fire(document, "visibilitychange");
    expect(tracker.active).toBe(true);
    hidden = true;
    fire(document, "visibilitychange");
    expect(tracker.active).toBe(false);
  });

  it("is abandoned after 30 seconds without a composition event", () => {
    const input = xtermInput();
    fire(input, "compositionstart");
    vi.advanceTimersByTime(TERMINAL_COMPOSITION_INACTIVITY_MS - 1);
    expect(tracker.active).toBe(true);
    vi.advanceTimersByTime(1);
    expect(tracker.active).toBe(false);
    expect(TERMINAL_COMPOSITION_INACTIVITY_MS).toBe(30_000);
  });

  it("each compositionupdate from the composing input pushes the deadline back", () => {
    const input = xtermInput();
    fire(input, "compositionstart");
    vi.advanceTimersByTime(TERMINAL_COMPOSITION_INACTIVITY_MS - 1);
    fire(input, "compositionupdate");
    vi.advanceTimersByTime(TERMINAL_COMPOSITION_INACTIVITY_MS - 1);
    expect(tracker.active).toBe(true);
    vi.advanceTimersByTime(1);
    expect(tracker.active).toBe(false);
  });

  it("an update from another input does not keep the composition alive", () => {
    const input = xtermInput();
    const other = xtermInput();
    fire(input, "compositionstart");
    vi.advanceTimersByTime(TERMINAL_COMPOSITION_INACTIVITY_MS - 1);
    fire(other, "compositionupdate");
    vi.advanceTimersByTime(1);
    expect(tracker.active).toBe(false);
  });

  it("a new composition restarts the deadline, and the first one's timer cannot end it", () => {
    const input = xtermInput();
    fire(input, "compositionstart");
    vi.advanceTimersByTime(TERMINAL_COMPOSITION_INACTIVITY_MS - 1);
    fire(input, "compositionstart");
    vi.advanceTimersByTime(1);
    expect(tracker.active).toBe(true);
  });

  it("an ended composition leaves no timer behind to end the next one early", () => {
    const input = xtermInput();
    fire(input, "compositionstart");
    vi.advanceTimersByTime(TERMINAL_COMPOSITION_INACTIVITY_MS - 1);
    fire(input, "compositionend");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("an update or end with no composition in progress starts nothing", () => {
    tracker.touch(null);
    tracker.endFrom(null);
    expect(tracker.active).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("the returned function removes every listener and forgets the composition", () => {
    const input = xtermInput();
    fire(input, "compositionstart");
    uninstall();
    expect(tracker.active).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    fire(input, "compositionstart");
    expect(tracker.active).toBe(false);

    // With the listeners gone, nothing the document sees can end a composition…
    tracker.start(input);
    hidden = true;
    fire(input, "compositionend");
    fire(input, "blur");
    fire(document, "visibilitychange");
    expect(tracker.active).toBe(true);
    // …or keep one alive past its deadline.
    vi.advanceTimersByTime(TERMINAL_COMPOSITION_INACTIVITY_MS - 1);
    fire(input, "compositionupdate");
    vi.advanceTimersByTime(1);
    expect(tracker.active).toBe(false);
    uninstall = () => {};
  });
});
