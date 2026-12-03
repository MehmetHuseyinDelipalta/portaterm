// src/webview/terminal/osc52.ts — OSC 52 clipboard writes from programs in the terminal.
//
// zellij and tmux own the mouse while they run: a drag selects inside them, and
// on release they ask the terminal to copy with `ESC ] 52 ; c ; <base64> BEL`.
// xterm.js parses OSC 52 but does nothing with it, so without this handler the
// copy is dropped. Only writes are honoured: a query (`?`) would let any program
// read the user's clipboard, and an empty payload (a "clear") is ignored too.

import type { IDisposable, Terminal } from "@xterm/xterm";
import { OSC52_MAX_TEXT_LENGTH } from "../../types/messages";

/** Selection targets OSC 52 names before the `;`: clipboard, primary, secondary, cut buffers. */
const SELECTION_TARGETS = /^[cpqs0-7]*$/;
/** Base64 characters, then padding; `atob` rejects padding in the wrong amount. */
const BASE64 = /^[A-Za-z0-9+/]+=*$/;
/** Longest base64 payload that can hold `OSC52_MAX_TEXT_LENGTH` bytes; a cheap check before decoding. */
const MAX_BASE64_LENGTH = Math.ceil(OSC52_MAX_TEXT_LENGTH / 3) * 4;

/**
 * The text an OSC 52 payload (`Pc;Pd`, what follows `52;`) asks to copy, or
 * `undefined` when it is not a write this terminal honours: a query, a clear,
 * a malformed or oversized payload.
 */
export function decodeOsc52Write(data: string): string | undefined {
  const separator = data.indexOf(";");
  if (separator < 0) {
    return undefined;
  }
  const targets = data.slice(0, separator);
  const payload = data.slice(separator + 1);
  if (!SELECTION_TARGETS.test(targets) || payload.length > MAX_BASE64_LENGTH || !BASE64.test(payload)) {
    return undefined;
  }
  let binary: string;
  try {
    binary = atob(payload);
  } catch {
    return undefined;
  }
  // The length check above admits up to two bytes past the cap; this is exact.
  if (binary.length > OSC52_MAX_TEXT_LENGTH) {
    return undefined;
  }
  // The pattern needs at least one base64 character and `atob` refuses a lone
  // one, so a write that got this far always decodes to at least one byte.
  return new TextDecoder().decode(Uint8Array.from(binary, (ch) => ch.charCodeAt(0)));
}

/**
 * Handle OSC 52 on `terminal`: each write it honours goes to `onCopy`. Every
 * OSC 52 is consumed, honoured or not, so none reaches another handler.
 */
export function registerOsc52Copy(terminal: Pick<Terminal, "parser">, onCopy: (text: string) => void): IDisposable {
  return terminal.parser.registerOscHandler(52, (data) => {
    const text = decodeOsc52Write(data);
    if (text !== undefined) {
      onCopy(text);
    }
    return true;
  });
}
