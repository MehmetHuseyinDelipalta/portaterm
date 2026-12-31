// src/webview/links/oscLinkHandler.ts — xterm.js linkHandler for OSC 8 hyperlinks.
//
// Modern CLI tools (ripgrep, ls --hyperlink, git, AI coding CLIs, etc.) emit
// OSC 8 hyperlinks (`\x1b]8;;URL\x1b\\label\x1b]8;;\x1b\\`). Without a custom
// `linkHandler`, xterm.js's built-in OscLinkProvider takes precedence over
// WebLinksAddon and falls back to `window.confirm()` + `window.open()`, which
// are silently blocked inside VS Code webviews, and drops `file://` links
// altogether because `allowNonHttpProtocols` defaults to false.
//
// This handler strictly allowlists:
// - `http://` and `https://` → posts `openLink` to the extension host
// - `file://` (any authority; the host accepts only this machine's, optional `#L<line>[C<col>]` or
//   `#<line>[:<col>]` fragment) → posts `openFile` to the extension host so
//   `openFileLink` / `expandTildeAndFileUri` applies full path normalization,
//   UNC/NUL guards, and the out-of-workspace confirmation modal.
// - `vscode://file/<path>[:<line>[:<col>]]` and its forks' spellings, which
//   ripgrep's `--hyperlink-format=vscode` prints → opened here, as `file://` is.
//
// All other protocols (`javascript:`, `data:`, `command:`, `mailto:`, etc.)
// are silently ignored.
//
// An OSC 8 link outranks the path detected in its label, so a file link also
// drives the hover preview the label would have had.

import type { ILink, ILinkHandler } from "@xterm/xterm";
import type { OpenFileMessage, WebViewToExtensionMessage } from "../../types/messages";
import type { HoverPreviewController } from "./HoverPreviewController";

/** Dependencies for `createOscLinkHandler`. */
export interface OscLinkHandlerDeps {
  /** Source terminal session id attached to `openFile` messages. */
  sessionId: string;
  /** Sends IPC messages from the webview to the extension host. */
  postMessage: (msg: WebViewToExtensionMessage) => void;
  /**
   * The terminal's hover-preview controller. Read on each hover: xterm takes the
   * handler in the terminal's constructor, before the controller can exist.
   */
  getHoverController?: () => HoverPreviewController | undefined;
}

/** Parsed target extracted from a local `file://` OSC 8 hyperlink. */
export interface ParsedOscFileUri {
  /** Canonical `file://[host]/...` URI (without fragment) for host-side resolution. */
  path: string;
  /** Optional 1-based line number extracted from a recognized hash fragment. */
  line?: number;
  /** Optional 1-based column number extracted from a recognized hash fragment. */
  col?: number;
}

const HTTP_SCHEME_RE = /^https?:\/\//i;
const FILE_SCHEME_RE = /^file:\/\//i;

/** `vscode://file/repo/a.ts:10:5` — the path, then an optional line and column. */
const EDITOR_FILE_RE = /^(?:vscode|vscode-insiders|vscodium|cursor):\/\/file(\/.*?)(?::(\d+)(?::(\d+))?)?$/i;

/** Matches GitHub / VS Code line fragments: `#L10`, `#L10-L20`, `#L10C5`, `#L10C5-L20C8`. */
const LINE_COL_L_HASH_RE = /^#L(\d+)(?:C(\d+))?(?:-L\d+(?:C\d+)?)?$/i;

/** Matches numeric line fragments: `#10`, `#10:5`. */
const LINE_COL_NUM_HASH_RE = /^#(\d+)(?::(\d+))?$/;

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value) || value < 1) {
    return undefined;
  }
  return value;
}

/** Rewrite an editor's own file URI as the `file://` one it stands for; any other URI is returned as is. */
function editorUriToFileUri(uri: string): string {
  const match = EDITOR_FILE_RE.exec(uri);
  if (!match) {
    return uri;
  }
  const [, path, line, col] = match;
  return `file://${path}${line ? `#L${line}` : ""}${col ? `C${col}` : ""}`;
}

/**
 * Validate and normalize a `file://` OSC 8 hyperlink URI (or an editor's spelling
 * of one) into a canonical `file://` path plus optional 1-based `line` / `col`
 * coordinates.
 *
 * Returns `undefined` for other schemes, malformed URIs, query strings, or
 * unrecognized fragments.
 */
export function parseOscFileUri(uri: string): ParsedOscFileUri | undefined {
  const fileUri = editorUriToFileUri(uri);
  if (!FILE_SCHEME_RE.test(fileUri)) {
    return undefined;
  }

  let parsed: URL;
  try {
    parsed = new URL(fileUri);
  } catch {
    return undefined;
  }

  if (parsed.search !== "") {
    return undefined;
  }

  if (parsed.pathname.length === 0 || parsed.pathname === "/") {
    return undefined;
  }

  let line: number | undefined;
  let col: number | undefined;
  if (parsed.hash !== "") {
    const match = LINE_COL_L_HASH_RE.exec(parsed.hash) ?? LINE_COL_NUM_HASH_RE.exec(parsed.hash);
    if (!match) {
      return undefined;
    }
    line = parsePositiveInt(match[1]);
    if (line === undefined) {
      return undefined;
    }
    if (match[2] !== undefined) {
      col = parsePositiveInt(match[2]);
      if (col === undefined) {
        return undefined;
      }
    }
  }

  // Build the canonical URI from WHATWG `parsed.pathname` so unencoded spaces
  // and non-ASCII characters emitted by some CLI tools are strictly
  // percent-encoded before reaching `vscode.Uri.parse(..., true)` on the host.
  // The authority is kept because only the host knows this machine's name;
  // `expandTildeAndFileUri` rejects every other one (UNC defense).
  const result: ParsedOscFileUri = { path: `file://${parsed.hostname}${parsed.pathname}` };
  if (line !== undefined) {
    result.line = line;
  }
  if (col !== undefined) {
    result.col = col;
  }
  return result;
}

/**
 * Create an xterm.js `ILinkHandler` for OSC 8 hyperlinks that routes clicks
 * through the extension host instead of blocked webview globals.
 */
export function createOscLinkHandler(deps: OscLinkHandlerDeps): ILinkHandler {
  /** The hovered link as the preview controller knows it; `leave` ends that same hover. */
  let hovered: ILink | undefined;

  return {
    allowNonHttpProtocols: true,
    activate(event, uri) {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();

      if (HTTP_SCHEME_RE.test(uri)) {
        deps.postMessage({ type: "openLink", url: uri });
        return;
      }

      const target = parseOscFileUri(uri);
      if (target) {
        const msg: OpenFileMessage = { type: "openFile", sessionId: deps.sessionId, ...target };
        deps.postMessage(msg);
      }
    },
    hover(event, uri, range) {
      const target = parseOscFileUri(uri);
      const controller = deps.getHoverController?.();
      if (!target || !controller) {
        return;
      }
      hovered = { text: uri, range, activate: () => {} };
      controller.attachHover(hovered, target.path, target.line);
      hovered.hover?.(event, uri);
    },
    leave(event, uri) {
      hovered?.leave?.(event, uri);
      hovered = undefined;
    },
  };
}
