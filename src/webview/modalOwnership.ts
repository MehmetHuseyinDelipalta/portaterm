// src/webview/modalOwnership.ts — Does an open modal dialog own the keyboard
// and the clipboard right now?
//
// The webview's document-level (capture) handlers turn shortcuts and pastes
// into PTY input for the active pane wherever focus is. While a modal dialog is
// open (a worktree prompt, Continue in New Session) that input belongs to the
// dialog: a shortcut or paste must not reach the shell behind it — not through
// those handlers, and not through xterm either when its input still has focus.
//
// A modal here is what the dialogs declare themselves to be: `aria-modal="true"`
// on a `dialog`/`alertdialog` role, in the document, and not hidden from
// assistive technology by itself or an ancestor (a section collapsed with its
// dialog still mounted does not own anything).

import { XTERM_INPUT_CLASS } from "./editableTarget";

const MODAL_SELECTOR = '[role~="dialog"][aria-modal="true"], [role~="alertdialog"][aria-modal="true"]';

function isHidden(element: Element): boolean {
  for (let current: Element | null = element; current; current = current.parentElement) {
    if (
      current.hasAttribute("hidden") ||
      current.getAttribute("aria-hidden") === "true" ||
      current.hasAttribute("inert")
    ) {
      return true;
    }
  }
  return false;
}

/** Whether a visible modal dialog is open in `doc`. */
export function hasOpenModal(doc: Document = document): boolean {
  // querySelectorAll only finds what is in the document: a removed dialog is gone.
  for (const dialog of doc.querySelectorAll(MODAL_SELECTOR)) {
    if (!isHidden(dialog)) {
      return true;
    }
  }
  return false;
}

/** Whether `target` is xterm's own input or anything inside a terminal. */
export function isXtermTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return target.classList.contains(XTERM_INPUT_CLASS) || target.closest(".xterm") !== null;
}

/**
 * Stand an event down while a modal is open. Returns whether it was: the
 * caller then does nothing with it. One aimed at xterm is consumed as well, so
 * xterm never sees it and the shell behind the dialog gets nothing; one inside
 * the dialog is left to the dialog.
 */
export function yieldToOpenModal(event: Event, doc: Document = document): boolean {
  if (!hasOpenModal(doc)) {
    return false;
  }
  if (isXtermTarget(event.target)) {
    event.preventDefault();
    event.stopPropagation();
  }
  return true;
}
