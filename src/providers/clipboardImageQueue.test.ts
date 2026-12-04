// src/providers/clipboardImageQueue.test.ts — clipboard-image operations from
// every terminal webview run one at a time, leave the clipboard alone for the
// signalled CLI to read it, give up on a hung operation without letting it act
// later, and answer each request with its own requestId.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sync = vi.hoisted(() => ({
  handlePasteClipboardImage: vi.fn(),
  handlePasteOsClipboardImage: vi.fn(),
  readImageFromOsClipboard: vi.fn(),
}));
vi.mock("./clipboardImageSync", () => sync);

import {
  CLIPBOARD_IMAGE_OPERATION_TIMEOUT_MS,
  CLIPBOARD_IMAGE_QUEUE_CAPACITY,
  CLIPBOARD_IMAGE_READ_GRACE_MS,
  type ClipboardImageLease,
  ClipboardImageQueue,
  clipboardImageQueue,
  dispatchClipboardImageMessage,
} from "./clipboardImageQueue";

/** A promise the test settles by hand. */
function gate<T = void>() {
  let open!: (value: T) => void;
  let fail!: (error: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { promise, open, fail };
}

/** Let every queued microtask (and the queue's awaits) run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 50; i++) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  sync.handlePasteClipboardImage.mockReset();
  sync.handlePasteOsClipboardImage.mockReset();
  sync.readImageFromOsClipboard.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const TIMING = { timeoutMs: 1000, graceMs: 100, capacity: 3 };

describe("ClipboardImageQueue", () => {
  it("ships with a 16-deep queue, a 15s timeout and a 500ms read grace", () => {
    expect(CLIPBOARD_IMAGE_QUEUE_CAPACITY).toBe(16);
    expect(CLIPBOARD_IMAGE_OPERATION_TIMEOUT_MS).toBe(15_000);
    expect(CLIPBOARD_IMAGE_READ_GRACE_MS).toBe(500);
  });

  it("runs operations one at a time, in the order they arrived", async () => {
    const queue = new ClipboardImageQueue(TIMING);
    const log: string[] = [];
    const first = gate();
    queue.enqueue(async () => {
      log.push("a start");
      await first.promise;
      log.push("a end");
    });
    queue.enqueue(async () => {
      log.push("b start");
    });
    await flush();
    expect(log).toEqual(["a start"]);
    expect(queue.pending).toBe(1);

    first.open();
    await flush();
    expect(log).toEqual(["a start", "a end", "b start"]);
    expect(queue.pending).toBe(0);
  });

  it("after an operation that typed a trigger, waits the grace period before the next", async () => {
    const queue = new ClipboardImageQueue(TIMING);
    const log: string[] = [];
    queue.enqueue(async (lease) => {
      lease.markTriggered();
      log.push("a");
    });
    queue.enqueue(async () => {
      log.push("b");
    });
    await flush();
    expect(log).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(TIMING.graceMs - 1);
    expect(log).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(log).toEqual(["a", "b"]);
  });

  it("goes straight on after an operation that typed nothing", async () => {
    const queue = new ClipboardImageQueue(TIMING);
    const log: string[] = [];
    queue.enqueue(async () => {
      log.push("a");
    });
    queue.enqueue(async () => {
      log.push("b");
    });
    await flush();
    expect(log).toEqual(["a", "b"]);
  });

  it("gives up on a hung operation at the timeout, moves on, and the lease goes stale", async () => {
    const queue = new ClipboardImageQueue(TIMING);
    const log: string[] = [];
    let hungLease: ClipboardImageLease | undefined;
    queue.enqueue(async (lease) => {
      hungLease = lease;
      await new Promise(() => {});
    });
    queue.enqueue(async () => {
      log.push("b");
    });
    await flush();
    expect(hungLease?.current).toBe(true);
    await vi.advanceTimersByTimeAsync(TIMING.timeoutMs - 1);
    expect(log).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(log).toEqual(["b"]);
    expect(hungLease?.current).toBe(false);
    expect(console.warn).toHaveBeenCalledWith("[Portaterm] clipboard image operation timed out — skipped");
  });

  it("a lease is stale once its operation finished, too", async () => {
    const queue = new ClipboardImageQueue(TIMING);
    let lease: ClipboardImageLease | undefined;
    queue.enqueue(async (l) => {
      lease = l;
    });
    await flush();
    expect(lease?.current).toBe(false);
    // and the finished operation left no timeout behind
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a trigger marked after the timeout does not hold the next operation back", async () => {
    const queue = new ClipboardImageQueue(TIMING);
    const log: string[] = [];
    const late = gate();
    queue.enqueue(async (lease) => {
      await late.promise;
      lease.markTriggered();
    });
    await vi.advanceTimersByTimeAsync(TIMING.timeoutMs);
    late.open();
    queue.enqueue(async () => {
      log.push("b");
    });
    await flush();
    expect(log).toEqual(["b"]);
  });

  it("an operation that fails after it timed out raises nothing", async () => {
    const queue = new ClipboardImageQueue(TIMING);
    const late = gate();
    queue.enqueue(() => late.promise);
    await vi.advanceTimersByTimeAsync(TIMING.timeoutMs);
    late.fail(new Error("osascript died late"));
    await flush();
    // An unhandled rejection would fail this run with an `Errors` line.
  });

  it("by default holds the clipboard 500ms for the CLI after a trigger", async () => {
    const queue = new ClipboardImageQueue();
    const log: string[] = [];
    queue.enqueue(async (lease) => lease.markTriggered());
    queue.enqueue(async () => void log.push("b"));
    await vi.advanceTimersByTimeAsync(CLIPBOARD_IMAGE_READ_GRACE_MS - 1);
    expect(log).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(log).toEqual(["b"]);
  });

  it("an operation that throws before it even returns does not stop the queue", async () => {
    const queue = new ClipboardImageQueue(TIMING);
    const log: string[] = [];
    queue.enqueue((() => {
      throw new Error("bad arguments");
    }) as never);
    queue.enqueue(async () => void log.push("b"));
    await flush();
    expect(log).toEqual(["b"]);
  });

  it("a failing operation does not stop the queue", async () => {
    const queue = new ClipboardImageQueue(TIMING);
    const log: string[] = [];
    queue.enqueue(async () => {
      throw new Error("osascript died");
    });
    queue.enqueue(async () => {
      log.push("b");
    });
    await flush();
    expect(log).toEqual(["b"]);
  });

  it("drops what arrives beyond its capacity, and takes work again once it drained", async () => {
    const queue = new ClipboardImageQueue(TIMING);
    const first = gate();
    const ran: number[] = [];
    queue.enqueue(() => first.promise); // running, not waiting
    for (let i = 1; i <= 3; i++) {
      expect(queue.enqueue(async () => void ran.push(i))).toBe(true);
    }
    expect(queue.enqueue(async () => void ran.push(4))).toBe(false);
    expect(queue.pending).toBe(3);
    expect(console.warn).toHaveBeenCalledWith("[Portaterm] clipboard image queue is full — paste dropped");

    first.open();
    await flush();
    expect(ran).toEqual([1, 2, 3]);
    expect(queue.enqueue(async () => void ran.push(5))).toBe(true);
    await flush();
    expect(ran).toEqual([1, 2, 3, 5]);
  });
});

describe("dispatchClipboardImageMessage", () => {
  function deps(sessions: Record<string, { isAgentLaunch?: boolean; shell?: string }> = {}) {
    const writes: Array<[string, string]> = [];
    const posted: unknown[] = [];
    const queue = new ClipboardImageQueue(TIMING);
    return {
      writes,
      posted,
      queue,
      deps: {
        getSession: (id: string) => sessions[id],
        writeToSession: (id: string, data: string) => void writes.push([id, data]),
        post: (msg: unknown) => void posted.push(msg),
        queue,
        platform: "linux" as NodeJS.Platform,
      },
    };
  }

  it("queues a webview-captured image with the pane's agent and platform, and types its trigger", async () => {
    const h = deps({ p1: { isAgentLaunch: true, shell: "/usr/local/bin/codex" } });
    sync.handlePasteClipboardImage.mockImplementation(async (payload, write) => write(payload.tabId, "TRIGGER"));

    expect(
      dispatchClipboardImageMessage(
        { type: "pasteClipboardImage", tabId: "p1", mimeType: "image/jpeg", data: "QUJD" },
        h.deps,
      ),
    ).toBe(true);
    await flush();

    expect(sync.handlePasteClipboardImage).toHaveBeenCalledWith(
      { tabId: "p1", mimeType: "image/jpeg", data: "QUJD" },
      expect.any(Function),
      { agentKind: "codex", platform: "linux" },
    );
    expect(h.writes).toEqual([["p1", "TRIGGER"]]);
  });

  it("names no agent for a session that was not an agent launch, and defaults the image type", async () => {
    const h = deps({ p1: { isAgentLaunch: false, shell: "/usr/local/bin/codex" } });
    sync.handlePasteClipboardImage.mockResolvedValue(undefined);
    dispatchClipboardImageMessage({ type: "pasteClipboardImage", tabId: "p1", data: "QUJD" }, h.deps);
    await flush();
    expect(sync.handlePasteClipboardImage).toHaveBeenCalledWith(
      { tabId: "p1", mimeType: "image/png", data: "QUJD" },
      expect.any(Function),
      { agentKind: undefined, platform: "linux" },
    );
  });

  it("uses the host's own platform unless told otherwise", async () => {
    const h = deps();
    sync.handlePasteClipboardImage.mockResolvedValue(undefined);
    dispatchClipboardImageMessage(
      { type: "pasteClipboardImage", tabId: "p1", data: "QUJD" },
      { ...h.deps, platform: undefined },
    );
    await flush();
    expect(sync.handlePasteClipboardImage.mock.calls[0][2].platform).toBe(process.platform);
  });

  it("holds the next operation back for the CLI after an image's trigger", async () => {
    const h = deps();
    sync.handlePasteClipboardImage.mockImplementation(async (payload, write) => write(payload.tabId, "T"));
    sync.readImageFromOsClipboard.mockResolvedValue(null);
    dispatchClipboardImageMessage({ type: "pasteClipboardImage", tabId: "p1", data: "QUJD" }, h.deps);
    dispatchClipboardImageMessage({ type: "requestClipboardImagePreview", tabId: "p2", requestId: "r2" }, h.deps);
    await flush();
    expect(sync.readImageFromOsClipboard).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(TIMING.graceMs);
    expect(sync.readImageFromOsClipboard).toHaveBeenCalledTimes(1);
  });

  it("does not take a message without a string tabId, or an image without string data", () => {
    const h = deps();
    expect(dispatchClipboardImageMessage({ type: "pasteClipboardImage", tabId: 7, data: "QUJD" }, h.deps)).toBe(false);
    expect(dispatchClipboardImageMessage({ type: "pasteClipboardImage", tabId: "p1", data: 7 }, h.deps)).toBe(false);
    expect(dispatchClipboardImageMessage({ type: "requestClipboardImagePreview" }, h.deps)).toBe(false);
    expect(h.queue.pending).toBe(0);
  });

  it("leaves any other message alone", () => {
    const h = deps();
    expect(dispatchClipboardImageMessage({ type: "input", tabId: "p1", data: "ls" }, h.deps)).toBe(false);
    expect(h.queue.pending).toBe(0);
  });

  it("answers a preview request with the clipboard's image and the request's id", async () => {
    const h = deps();
    sync.readImageFromOsClipboard.mockResolvedValue({ mimeType: "image/jpeg", data: "UE5H" });
    expect(
      dispatchClipboardImageMessage({ type: "requestClipboardImagePreview", tabId: "p1", requestId: "r1" }, h.deps),
    ).toBe(true);
    await flush();
    expect(h.posted).toEqual([
      { type: "clipboardImagePreview", tabId: "p1", requestId: "r1", mimeType: "image/jpeg", data: "UE5H" },
    ]);
  });

  it("answers a preview request with an empty image when the clipboard holds none", async () => {
    const h = deps();
    sync.readImageFromOsClipboard.mockResolvedValue(null);
    dispatchClipboardImageMessage({ type: "requestClipboardImagePreview", tabId: "p1", requestId: "r1" }, h.deps);
    await flush();
    expect(h.posted).toEqual([
      { type: "clipboardImagePreview", tabId: "p1", requestId: "r1", mimeType: "image/png", data: "" },
    ]);
    expect(h.writes).toEqual([]);
  });

  it("passes no requestId on when the request had none", async () => {
    const h = deps();
    sync.readImageFromOsClipboard.mockResolvedValue(null);
    dispatchClipboardImageMessage({ type: "requestClipboardImagePreview", tabId: "p1", requestId: 5 }, h.deps);
    await flush();
    expect(h.posted).toEqual([expect.objectContaining({ requestId: undefined })]);
  });

  it("types the trigger for an OS-clipboard paste that found an image, and answers with it", async () => {
    const h = deps({ p1: { isAgentLaunch: true, shell: "claude" } });
    sync.handlePasteOsClipboardImage.mockImplementation(async (tabId, write) => {
      write(tabId, "T");
      return { mimeType: "image/png", data: "UE5H" };
    });
    expect(dispatchClipboardImageMessage({ type: "pasteOsClipboardImage", tabId: "p1", requestId: "r1" }, h.deps)).toBe(
      true,
    );
    await flush();
    expect(sync.handlePasteOsClipboardImage).toHaveBeenCalledWith("p1", expect.any(Function), {
      agentKind: "claude",
      platform: "linux",
    });
    expect(h.writes).toEqual([["p1", "T"]]);
    expect(h.posted).toEqual([
      { type: "clipboardImagePreview", tabId: "p1", requestId: "r1", mimeType: "image/png", data: "UE5H" },
    ]);
  });

  it("answers an OS-clipboard paste that found nothing with a miss", async () => {
    const h = deps();
    sync.handlePasteOsClipboardImage.mockResolvedValue(null);
    dispatchClipboardImageMessage({ type: "pasteOsClipboardImage", tabId: "p1", requestId: "r1" }, h.deps);
    await flush();
    expect(h.posted).toEqual([{ type: "osClipboardPasteMiss", tabId: "p1", requestId: "r1" }]);
  });

  it("a timed-out operation neither types its trigger nor answers when it finally finishes", async () => {
    const h = deps();
    const slow = gate<{ mimeType: string; data: string }>();
    let write!: (id: string, data: string) => void;
    sync.handlePasteOsClipboardImage.mockImplementation(async (_tabId, w) => {
      write = w;
      return slow.promise;
    });
    sync.readImageFromOsClipboard.mockImplementation(() => slow.promise);
    dispatchClipboardImageMessage({ type: "pasteOsClipboardImage", tabId: "p1", requestId: "r1" }, h.deps);
    dispatchClipboardImageMessage({ type: "requestClipboardImagePreview", tabId: "p2", requestId: "r2" }, h.deps);
    await vi.advanceTimersByTimeAsync(TIMING.timeoutMs * 2);

    write("p1", "T");
    slow.open({ mimeType: "image/png", data: "UE5H" });
    await flush();
    expect(h.writes).toEqual([]);
    expect(h.posted).toEqual([]);
  });

  it("without a queue of its own, uses the host's one shared queue", async () => {
    const h = deps();
    const busy = gate();
    clipboardImageQueue.enqueue(() => busy.promise);
    sync.handlePasteClipboardImage.mockResolvedValue(undefined);
    dispatchClipboardImageMessage(
      { type: "pasteClipboardImage", tabId: "p1", data: "QUJD" },
      { ...h.deps, queue: undefined },
    );
    await flush();
    expect(sync.handlePasteClipboardImage).not.toHaveBeenCalled();
    busy.open();
    await flush();
    expect(sync.handlePasteClipboardImage).toHaveBeenCalledTimes(1);
  });
});
