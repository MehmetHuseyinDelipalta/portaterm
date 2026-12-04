// src/webview/clipboardImageRequests.test.ts — a host clipboard-image reply is
// used only for the pane's newest request, once, and in time.

import { describe, expect, it } from "vitest";
import { CLIPBOARD_IMAGE_REQUEST_TTL_MS, ClipboardImageRequests } from "./clipboardImageRequests";

describe("ClipboardImageRequests", () => {
  it("accepts the reply to a pane's open request, once", () => {
    const requests = new ClipboardImageRequests(() => 0);
    const id = requests.request("p1");
    expect(requests.settle("p1", id)).toBe(true);
    expect(requests.settle("p1", id)).toBe(false);
  });

  it("gives each request its own id", () => {
    const requests = new ClipboardImageRequests(() => 0);
    const a = requests.request("p1");
    const b = requests.request("p2");
    expect(a).not.toBe(b);
    expect(requests.settle("p1", a)).toBe(true);
    expect(requests.settle("p2", b)).toBe(true);
  });

  it("refuses a reply carrying another pane's id, or none", () => {
    const requests = new ClipboardImageRequests(() => 0);
    const forP2 = requests.request("p2");
    requests.request("p1");
    expect(requests.settle("p1", forP2)).toBe(false);
    expect(requests.settle("p1", undefined)).toBe(false);
    expect(requests.settle("p3", forP2)).toBe(false);
    // A pane with no request open refuses an id-less reply too.
    expect(requests.settle("p9", undefined)).toBe(false);
  });

  it("a newer request for the pane supersedes the older one", () => {
    const requests = new ClipboardImageRequests(() => 0);
    const older = requests.request("p1");
    const newer = requests.request("p1");
    expect(requests.settle("p1", older)).toBe(false);
    expect(requests.settle("p1", newer)).toBe(true);
  });

  it("a newer paste in the pane leaves no request open", () => {
    const requests = new ClipboardImageRequests(() => 0);
    const id = requests.request("p1");
    const other = requests.request("p2");
    requests.supersede("p1");
    expect(requests.settle("p1", id)).toBe(false);
    expect(requests.settle("p2", other)).toBe(true);
  });

  it("refuses a reply later than 15 seconds, and closes the request all the same", () => {
    let now = 1000;
    const requests = new ClipboardImageRequests(() => now);
    const onTime = requests.request("p1");
    now += CLIPBOARD_IMAGE_REQUEST_TTL_MS;
    expect(requests.settle("p1", onTime)).toBe(true);

    const late = requests.request("p1");
    now += CLIPBOARD_IMAGE_REQUEST_TTL_MS + 1;
    expect(requests.settle("p1", late)).toBe(false);
    now -= CLIPBOARD_IMAGE_REQUEST_TTL_MS + 1;
    expect(requests.settle("p1", late)).toBe(false);
    expect(CLIPBOARD_IMAGE_REQUEST_TTL_MS).toBe(15_000);
  });

  it("reads the wall clock by default", () => {
    const requests = new ClipboardImageRequests();
    expect(requests.settle("p1", requests.request("p1"))).toBe(true);
  });
});
