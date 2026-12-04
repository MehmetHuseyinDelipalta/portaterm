// @vitest-environment jsdom
// src/webview/modalOwnership.test.ts — an open modal dialog owns the keyboard
// and the clipboard; one aimed at xterm is consumed, one in the dialog is left
// to it.

import { beforeEach, describe, expect, it } from "vitest";
import { hasOpenModal, isXtermTarget, yieldToOpenModal } from "./modalOwnership";

function mount(html: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.appendChild(host);
  return host.firstElementChild as HTMLElement;
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("hasOpenModal", () => {
  it("is false with no dialog", () => {
    expect(hasOpenModal(document)).toBe(false);
  });

  it.each([
    ["a modal dialog", "<div role='dialog' aria-modal='true'></div>"],
    ["a modal alertdialog", "<div role='alertdialog' aria-modal='true'></div>"],
    ["a role list naming dialog", "<div role='dialog presentation' aria-modal='true'></div>"],
  ])("is true for %s", (_label, html) => {
    mount(html);
    expect(hasOpenModal(document)).toBe(true);
  });

  it.each([
    ["a non-modal dialog", "<div role='dialog'></div>"],
    ["aria-modal='false'", "<div role='dialog' aria-modal='false'></div>"],
    ["aria-modal without a dialog role", "<div aria-modal='true'></div>"],
    ["a hidden dialog", "<div role='dialog' aria-modal='true' hidden></div>"],
    ["a dialog under a hidden section", "<section hidden><div role='dialog' aria-modal='true'></div></section>"],
    ["an aria-hidden dialog", "<div role='dialog' aria-modal='true' aria-hidden='true'></div>"],
    [
      "a dialog under an aria-hidden section",
      "<section aria-hidden='true'><div role='dialog' aria-modal='true'></div></section>",
    ],
    ["a dialog under an inert section", "<section inert><div role='dialog' aria-modal='true'></div></section>"],
  ])("is false for %s", (_label, html) => {
    mount(html);
    expect(hasOpenModal(document)).toBe(false);
  });

  it("is true while any one of several dialogs is open", () => {
    mount("<div role='dialog' aria-modal='true' hidden></div>");
    mount("<div role='dialog' aria-modal='true'></div>");
    expect(hasOpenModal(document)).toBe(true);
  });

  it("is false again once the dialog is removed", () => {
    const dialog = mount("<div role='dialog' aria-modal='true'></div>");
    dialog.remove();
    expect(hasOpenModal(document)).toBe(false);
  });

  it("reads the webview's own document by default", () => {
    mount("<div role='dialog' aria-modal='true'></div>");
    expect(hasOpenModal()).toBe(true);
  });
});

describe("isXtermTarget", () => {
  it("is true for xterm's input and anything inside a terminal", () => {
    expect(isXtermTarget(mount("<textarea class='xterm-helper-textarea'></textarea>"))).toBe(true);
    const term = mount("<div class='xterm'><div><span></span></div></div>");
    expect(isXtermTarget(term)).toBe(true);
    expect(isXtermTarget(term.querySelector("span"))).toBe(true);
  });

  it("is false for anything else", () => {
    expect(isXtermTarget(mount("<button></button>"))).toBe(false);
    expect(isXtermTarget(mount("<textarea></textarea>"))).toBe(false);
    expect(isXtermTarget(document)).toBe(false);
    expect(isXtermTarget(window)).toBe(false);
    expect(isXtermTarget(null)).toBe(false);
  });
});

describe("yieldToOpenModal", () => {
  function dispatch(target: Element): { event: Event; reachedTarget: boolean; yielded: boolean } {
    let yielded = false;
    let reachedTarget = false;
    const capture = (e: Event) => {
      yielded = yieldToOpenModal(e, document);
    };
    const atTarget = () => {
      reachedTarget = true;
    };
    document.addEventListener("keydown", capture, true);
    target.addEventListener("keydown", atTarget);
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    document.removeEventListener("keydown", capture, true);
    target.removeEventListener("keydown", atTarget);
    return { event, reachedTarget, yielded };
  }

  it("without a modal, yields nothing and leaves the event alone", () => {
    const xterm = mount("<textarea class='xterm-helper-textarea'></textarea>");
    expect(dispatch(xterm)).toMatchObject({ yielded: false, reachedTarget: true });
    expect(dispatch(xterm).event.defaultPrevented).toBe(false);
  });

  it("with a modal, consumes an event aimed at xterm before xterm sees it", () => {
    mount("<div role='dialog' aria-modal='true'></div>");
    const xterm = mount("<textarea class='xterm-helper-textarea'></textarea>");
    const result = dispatch(xterm);
    expect(result).toMatchObject({ yielded: true, reachedTarget: false });
    expect(result.event.defaultPrevented).toBe(true);
  });

  it("with a modal, leaves an event inside the dialog to the dialog", () => {
    const dialog = mount("<div role='dialog' aria-modal='true'><button></button></div>");
    const result = dispatch(dialog.querySelector("button")!);
    expect(result).toMatchObject({ yielded: true, reachedTarget: true });
    expect(result.event.defaultPrevented).toBe(false);
  });
});
