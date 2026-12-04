// src/providers/clipboardImageQueue.ts — One OS clipboard, one image operation
// at a time.
//
// An image paste reaches an AI CLI through the OS clipboard: the host writes
// the image there (or reads what is there) and then types a trigger into the
// pane's PTY, and the CLI reads the clipboard itself. The sidebar, the panel
// and every editor terminal share that clipboard. Run side by side, two pastes
// interleave — pane A's image written, pane B's image written, A's trigger
// sent — and A's CLI reads B's image.
//
// Every clipboard-image message from every terminal webview therefore goes
// through the single queue below, owned by the extension host:
//   - operations run one at a time, in arrival order;
//   - after one that typed a trigger, the next waits a short grace period so
//     the CLI that was signalled can read the clipboard before it changes;
//   - an operation that hangs (a stuck clipboard tool) is given up after a
//     timeout, and from then on it can neither type a trigger nor reply;
//   - a burst beyond the queue's capacity is dropped rather than queued
//     without bound.
//
// Replies to a webview's requests echo its `requestId`, so the webview can
// match each reply to the request — and the pane — that asked for it.

import type { ExtensionToWebViewMessage } from "../types/messages";
import { agentKindForExecutable } from "../vault/registry";
import { handlePasteClipboardImage, handlePasteOsClipboardImage, readImageFromOsClipboard } from "./clipboardImageSync";

/** Most operations waiting at once; more are dropped. */
export const CLIPBOARD_IMAGE_QUEUE_CAPACITY = 16;
/** How long one operation may run before the queue gives up on it. */
export const CLIPBOARD_IMAGE_OPERATION_TIMEOUT_MS = 15_000;
/** After a trigger, how long the clipboard is left alone for the CLI to read it. */
export const CLIPBOARD_IMAGE_READ_GRACE_MS = 500;

/** What an operation may do while it holds the clipboard. */
export interface ClipboardImageLease {
  /** False once the queue has given up on the operation (timed out). */
  readonly current: boolean;
  /** Record that a PTY trigger was typed, so the next operation waits for the CLI. */
  markTriggered(): void;
}

type Operation = (lease: ClipboardImageLease) => Promise<void>;

export class ClipboardImageQueue {
  private readonly waiting: Operation[] = [];
  private running = false;

  constructor(
    private readonly timing = {
      timeoutMs: CLIPBOARD_IMAGE_OPERATION_TIMEOUT_MS,
      graceMs: CLIPBOARD_IMAGE_READ_GRACE_MS,
      capacity: CLIPBOARD_IMAGE_QUEUE_CAPACITY,
    },
  ) {}

  /** Number of operations waiting to run (the running one not counted). */
  get pending(): number {
    return this.waiting.length;
  }

  /** Queue `operation`. Returns false when the queue is full and it was dropped. */
  enqueue(operation: Operation): boolean {
    if (this.waiting.length >= this.timing.capacity) {
      console.warn("[Portaterm] clipboard image queue is full — paste dropped");
      return false;
    }
    this.waiting.push(operation);
    if (!this.running) {
      void this.drain();
    }
    return true;
  }

  private async drain(): Promise<void> {
    this.running = true;
    try {
      for (let operation = this.waiting.shift(); operation; operation = this.waiting.shift()) {
        const triggered = await this.runOne(operation);
        if (triggered) {
          await delay(this.timing.graceMs);
        }
      }
    } finally {
      this.running = false;
    }
  }

  /** Run one operation to completion or timeout; resolves whether it typed a trigger. */
  private async runOne(operation: Operation): Promise<boolean> {
    let current = true;
    let triggered = false;
    const lease: ClipboardImageLease = {
      get current() {
        return current;
      },
      markTriggered: () => {
        triggered = true;
      },
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        console.warn("[Portaterm] clipboard image operation timed out — skipped");
        resolve();
      }, this.timing.timeoutMs);
    });
    try {
      // Started inside a promise, so even a synchronous throw cannot escape the
      // queue; a failure — before or after the timeout — is the operation's own.
      const run = Promise.resolve().then(() => operation(lease));
      await Promise.race([run, timedOut]).catch(() => {});
    } finally {
      current = false;
      clearTimeout(timer);
    }
    return triggered;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The extension host's one queue, shared by every terminal webview. */
export const clipboardImageQueue = new ClipboardImageQueue();

/** What `dispatchClipboardImageMessage` needs from the provider that received the message. */
export interface ClipboardImageDispatchDeps {
  getSession(sessionId: string): { isAgentLaunch?: boolean; shell?: string } | undefined;
  writeToSession(sessionId: string, data: string): void;
  /** Post to the webview the message came from. */
  post(message: ExtensionToWebViewMessage): void;
  /** The queue to use; the shared one unless a test gives its own. */
  queue?: ClipboardImageQueue;
  platform?: NodeJS.Platform;
}

type ClipboardImageRequest = {
  type?: unknown;
  tabId?: unknown;
  requestId?: unknown;
  mimeType?: unknown;
  data?: unknown;
};

/**
 * Handle a clipboard-image message from a terminal webview, if `message` is
 * one: `pasteClipboardImage`, `requestClipboardImagePreview` or
 * `pasteOsClipboardImage`. Returns whether it was. The work is queued; the
 * reply, if any, goes to `deps.post` and carries the request's `requestId`.
 */
export function dispatchClipboardImageMessage(
  message: ClipboardImageRequest,
  deps: ClipboardImageDispatchDeps,
): boolean {
  const queue = deps.queue ?? clipboardImageQueue;
  const platform = deps.platform ?? process.platform;
  const tabId = message.tabId;
  if (typeof tabId !== "string") {
    return false;
  }
  const requestId = typeof message.requestId === "string" ? message.requestId : undefined;
  // The CLI's trigger is resolved when the operation runs, from the session as it is then.
  const agentKind = () => {
    const session = deps.getSession(tabId);
    return session?.isAgentLaunch ? agentKindForExecutable(session.shell) : undefined;
  };
  // Only a live lease types into the PTY or answers the webview.
  const writer = (lease: ClipboardImageLease) => (sessionId: string, data: string) => {
    if (lease.current) {
      deps.writeToSession(sessionId, data);
      lease.markTriggered();
    }
  };
  const reply = (lease: ClipboardImageLease, msg: ExtensionToWebViewMessage) => {
    if (lease.current) {
      deps.post(msg);
    }
  };

  switch (message.type) {
    case "pasteClipboardImage": {
      if (typeof message.data !== "string") {
        return false;
      }
      const payload = {
        tabId,
        mimeType: typeof message.mimeType === "string" ? message.mimeType : "image/png",
        data: message.data,
      };
      queue.enqueue((lease) => handlePasteClipboardImage(payload, writer(lease), { agentKind: agentKind(), platform }));
      return true;
    }

    case "requestClipboardImagePreview":
      // No agent gate: the CLI may be launched by hand (session.shell is the
      // plain shell, not the agent executable), so we can't detect "is an
      // agent" host-side. Preview-only — the CLI already received the image
      // natively (macOS Ctrl+V → \x16). Queued all the same: the read must not
      // see another pane's image half-way through being pasted.
      queue.enqueue(async (lease) => {
        const img = await readImageFromOsClipboard();
        reply(lease, {
          type: "clipboardImagePreview",
          tabId,
          requestId,
          mimeType: img?.mimeType ?? "image/png",
          data: img?.data ?? "",
        });
      });
      return true;

    case "pasteOsClipboardImage":
      queue.enqueue(async (lease) => {
        const img = await handlePasteOsClipboardImage(tabId, writer(lease), { agentKind: agentKind(), platform });
        reply(
          lease,
          img
            ? { type: "clipboardImagePreview", tabId, requestId, mimeType: img.mimeType, data: img.data }
            : { type: "osClipboardPasteMiss", tabId, requestId },
        );
      });
      return true;

    default:
      return false;
  }
}
