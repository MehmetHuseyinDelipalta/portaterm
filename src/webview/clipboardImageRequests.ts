// src/webview/clipboardImageRequests.ts — Match each host clipboard-image reply
// to the request, and the pane, that asked for it.
//
// Two requests ask the host to read the OS clipboard for a pane —
// `requestClipboardImagePreview` (macOS Ctrl+V preview) and
// `pasteOsClipboardImage` (Windows DIB paste) — and the host answers each with
// `clipboardImagePreview` or `osClipboardPasteMiss`. Host clipboard work is
// queued behind other panes' and other webviews' pastes, so a reply can come
// late: after the user pasted again in the same pane, or long after the paste
// it belonged to. Such a reply would add an image to the pane's preview cache
// that its placeholder never referred to.
//
// Each request gets an id; a pane has at most one request open, and a newer
// request or paste for the pane supersedes it. A reply is accepted only when
// its id is the pane's open request and it came back within the time limit.

/** A reply later than this is stale: the host gave up on, or long finished, the paste it belonged to. */
export const CLIPBOARD_IMAGE_REQUEST_TTL_MS = 15_000;

export class ClipboardImageRequests {
  private seq = 0;
  private readonly open = new Map<string, { requestId: string; openedAt: number }>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** Open a request for `tabId`, superseding any it had open; returns the id to send. */
  request(tabId: string): string {
    const requestId = `clipboard-image-${++this.seq}`;
    this.open.set(tabId, { requestId, openedAt: this.now() });
    return requestId;
  }

  /** A newer paste began in `tabId`: no reply to an older request for it is wanted. */
  supersede(tabId: string): void {
    this.open.delete(tabId);
  }

  /**
   * Close the request a reply answers. Returns whether the reply is the one
   * `tabId` is waiting for and still in time — only then may it be used.
   */
  settle(tabId: string, requestId: string | undefined): boolean {
    const pending = this.open.get(tabId);
    if (pending === undefined || pending.requestId !== requestId) {
      return false;
    }
    this.open.delete(tabId);
    return this.now() - pending.openedAt <= CLIPBOARD_IMAGE_REQUEST_TTL_MS;
  }
}
