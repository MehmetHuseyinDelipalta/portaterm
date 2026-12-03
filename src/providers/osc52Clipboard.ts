// src/providers/osc52Clipboard.ts — the host half of OSC 52 copy.
//
// The webview decodes a program's OSC 52 write (zellij, tmux, an editor over
// SSH) and posts the text; this writes it with the VS Code clipboard, which
// works whether or not the webview holds focus. See src/webview/terminal/osc52.ts.

import * as vscode from "vscode";
import { OSC52_MAX_TEXT_LENGTH } from "../types/messages";

/** `portaterm.clipboard.osc52Write`: whether programs in the terminal may write the clipboard. */
export const OSC52_WRITE_SETTING = "clipboard.osc52Write";

export interface Osc52ClipboardDeps {
  isEnabled(): boolean;
  writeText(text: string): Thenable<void>;
}

const defaultDeps: Osc52ClipboardDeps = {
  isEnabled: () => vscode.workspace.getConfiguration("portaterm").get<boolean>(OSC52_WRITE_SETTING, true) !== false,
  writeText: (text) => vscode.env.clipboard.writeText(text),
};

/**
 * Write an `osc52Copy` message's text to the clipboard. Returns whether it did:
 * not when the setting is off, nor for a text that is missing, empty or over
 * `OSC52_MAX_TEXT_LENGTH` — the webview already refuses those, and the host
 * does not trust it to.
 */
export async function handleOsc52Copy(
  message: { text?: unknown },
  deps: Osc52ClipboardDeps = defaultDeps,
): Promise<boolean> {
  const { text } = message;
  if (typeof text !== "string" || text.length === 0 || text.length > OSC52_MAX_TEXT_LENGTH) {
    return false;
  }
  if (!deps.isEnabled()) {
    return false;
  }
  try {
    await deps.writeText(text);
    return true;
  } catch (err) {
    console.warn("[Portaterm] OSC 52 clipboard write failed:", err);
    return false;
  }
}
