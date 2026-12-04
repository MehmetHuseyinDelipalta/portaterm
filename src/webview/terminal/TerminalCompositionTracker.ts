// src/webview/terminal/TerminalCompositionTracker.ts — Is an IME composition
// running in a terminal right now?
//
// While one is, the webview's key handlers stand aside so the IME gets every
// key (a Korean or Japanese candidate list, a dead-key accent). The answer used
// to be a flag that `compositionstart` set and `compositionend` cleared — and a
// composition that never ended (focus moved mid-composition, the view was
// hidden, the IME crashed, the browser simply dropped the event) left it set,
// which turned every terminal shortcut off until the window was reloaded.
//
// A composition is now owned by the xterm input that started it, and it is
// abandoned, not waited on, when that input loses focus, when the view is
// hidden, or after 30 seconds without a composition event. Compositions in a
// text field (tab rename, vault search) are not tracked here: those fields own
// their keys anyway, and a keydown during them carries `isComposing` itself.

import { XTERM_INPUT_CLASS } from "../editableTarget";

/** How long a composition may go without an event before it is treated as abandoned. */
export const TERMINAL_COMPOSITION_INACTIVITY_MS = 30_000;

function isXtermInput(target: EventTarget | null): target is Element {
  return target instanceof Element && target.classList.contains(XTERM_INPUT_CLASS);
}

export class TerminalCompositionTracker {
  private owner: EventTarget | null = null;
  private deadline: ReturnType<typeof setTimeout> | undefined;

  /** Whether a terminal's IME composition is in progress. */
  get active(): boolean {
    return this.owner !== null;
  }

  /**
   * Listen on `doc` for the events that start, keep alive and end a
   * composition. Returns the function that removes every listener again.
   */
  install(doc: Document): () => void {
    const onStart = (e: Event) => this.start(e.target);
    const onUpdate = (e: Event) => this.touch(e.target);
    const onEnd = (e: Event) => this.endFrom(e.target);
    // `blur` does not bubble: only a capture listener on the document sees it.
    const onBlur = (e: Event) => this.endFrom(e.target);
    const onVisibility = () => {
      if (doc.hidden) {
        this.reset();
      }
    };
    doc.addEventListener("compositionstart", onStart);
    doc.addEventListener("compositionupdate", onUpdate);
    doc.addEventListener("compositionend", onEnd);
    doc.addEventListener("blur", onBlur, true);
    doc.addEventListener("visibilitychange", onVisibility);
    return () => {
      doc.removeEventListener("compositionstart", onStart);
      doc.removeEventListener("compositionupdate", onUpdate);
      doc.removeEventListener("compositionend", onEnd);
      doc.removeEventListener("blur", onBlur, true);
      doc.removeEventListener("visibilitychange", onVisibility);
      this.reset();
    };
  }

  /** A composition started on `target`; only xterm's input is tracked. */
  start(target: EventTarget | null): void {
    if (!isXtermInput(target)) {
      return;
    }
    this.owner = target;
    this.armDeadline();
  }

  /** The owner's composition is still going: push the inactivity deadline back. */
  touch(target: EventTarget | null): void {
    if (this.owner !== null && target === this.owner) {
      this.armDeadline();
    }
  }

  /** The owner ended its composition, or lost focus. Anyone else's event is ignored. */
  endFrom(target: EventTarget | null): void {
    if (this.owner !== null && target === this.owner) {
      this.reset();
    }
  }

  /** Forget any composition in progress. */
  reset(): void {
    this.owner = null;
    if (this.deadline !== undefined) {
      clearTimeout(this.deadline);
      this.deadline = undefined;
    }
  }

  private armDeadline(): void {
    if (this.deadline !== undefined) {
      clearTimeout(this.deadline);
    }
    this.deadline = setTimeout(() => {
      this.deadline = undefined;
      this.owner = null;
    }, TERMINAL_COMPOSITION_INACTIVITY_MS);
  }
}
