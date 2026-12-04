// @vitest-environment jsdom
// src/webview/terminal/TerminalFactory.webgl.test.ts — every path that loads the
// WebGL renderer applies the canvas font fix to this window first, so the glyph
// atlas is never built while the canvas still rejects a font with leading
// whitespace (xterm.js#6297), and a failure turns WebGL off for later terminals.
// A lost context, or `gpuAcceleration` switched off, leaves xterm on its DOM
// renderer with every row repainted; switching back on reloads WebGL in place.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { TerminalFactory, type TerminalFactoryDeps } from "./TerminalFactory";

const seen = vi.hoisted(() => ({
  log: [] as string[],
  fixTargets: [] as unknown[],
  fixThrows: false,
  contextLoss: [] as Array<() => void>,
  disposed: 0,
  refreshes: [] as Array<[number, number]>,
}));

const xterm = vi.hoisted(() => {
  class FakeTerminal {
    element: HTMLElement | undefined = undefined;
    options: Record<string, unknown> = {};
    rows = 24;
    cols = 80;
    buffer = { active: { cursorY: 0, length: 0, getLine: () => undefined, viewportY: 0 } };
    parser = { registerOscHandler: () => ({ dispose: () => {} }) };
    _core = { coreService: { onUserInput: () => ({ dispose: () => {} }) } };
    loadAddon = (addon: unknown) => {
      if ((addon as { kind?: string }).kind === "webgl") {
        seen.log.push("loadAddon webgl");
      }
    };
    open = () => {
      this.element = document.createElement("div");
      seen.log.push("open");
    };
    refresh = (start: number, end: number) => {
      seen.log.push("refresh");
      seen.refreshes.push([start, end]);
    };
    focus = () => {};
    resize = () => {};
    write = () => {};
    dispose = () => {};
    attachCustomKeyEventHandler = () => {};
    registerLinkProvider = () => ({ dispose: () => {} });
    onData = () => ({ dispose: () => {} });
    onResize = () => ({ dispose: () => {} });
    onTitleChange = () => ({ dispose: () => {} });
  }
  return { FakeTerminal };
});

vi.mock("@xterm/xterm", () => ({ Terminal: xterm.FakeTerminal }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class {} }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: class {} }));
vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class {
    kind = "webgl";
    constructor() {
      seen.log.push("new WebglAddon");
    }
    onContextLoss(listener: () => void) {
      seen.contextLoss.push(listener);
    }
    dispose() {
      seen.disposed++;
      seen.log.push("dispose webgl");
    }
  },
}));
vi.mock("./canvasFontFix", () => ({
  ensureCanvasFontLeadingWhitespaceFix: (target: unknown) => {
    seen.log.push("canvas font fix");
    seen.fixTargets.push(target);
    if (seen.fixThrows) {
      throw new Error("defineProperty refused");
    }
  },
}));

const CONFIG = { fontSize: 14, fontFamily: "monospace", cursorBlink: false, scrollback: 1000 };

function makeFactory(currentConfig: Record<string, unknown> = { ...CONFIG }): TerminalFactory {
  const deps: TerminalFactoryDeps = {
    themeManager: { getTheme: () => ({}), getMinimumContrastRatio: () => 1 } as never,
    store: {
      terminals: new Map(),
      tabLayouts: new Map(),
      tabActivePaneIds: new Map(),
      activeTabId: null,
      currentConfig,
      persist: vi.fn(),
    } as never,
    postMessage: vi.fn(),
    onTabBarUpdate: vi.fn(),
    getIsComposing: () => false,
    getHoverPreviewTheme: () => "dark",
    getHoverPreviewSettings: () => ({ enabled: false, delay: 300, blockSensitive: true }),
  };
  return new TerminalFactory(deps);
}

beforeEach(() => {
  document.body.innerHTML = '<div id="terminal-container"></div>';
  seen.log.length = 0;
  seen.fixTargets.length = 0;
  seen.fixThrows = false;
  seen.contextLoss.length = 0;
  seen.disposed = 0;
  seen.refreshes.length = 0;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("TerminalFactory WebGL loading", () => {
  it("applies the canvas font fix to this window before creating the WebGL addon", () => {
    makeFactory().createTerminal("t1", "Terminal 1", CONFIG, true);
    expect(seen.log).toEqual(["open", "canvas font fix", "new WebglAddon", "loadAddon webgl"]);
    expect(seen.fixTargets).toEqual([window]);
  });

  it("does the same for a deferred terminal when it is attached", () => {
    const factory = makeFactory();
    const instance = factory.createTerminal("t1", "Terminal 1", CONFIG, true, null, { deferOpen: true });
    expect(seen.log).toEqual([]);
    factory.attachDeferredTerminal(instance);
    expect(seen.log).toEqual(["open", "canvas font fix", "new WebglAddon", "loadAddon webgl"]);
    expect(seen.fixTargets).toEqual([window]);
  });

  it("turns WebGL off for later terminals, on both paths, when loading it throws", () => {
    const factory = makeFactory();
    seen.fixThrows = true;
    factory.createTerminal("t1", "Terminal 1", CONFIG, true);
    expect(seen.log).toEqual(["open", "canvas font fix"]);

    seen.fixThrows = false;
    seen.log.length = 0;
    factory.createTerminal("t2", "Terminal 2", CONFIG, true);
    const deferred = factory.createTerminal("t3", "Terminal 3", CONFIG, true, null, { deferOpen: true });
    factory.attachDeferredTerminal(deferred);
    expect(seen.log).toEqual(["open", "open"]);
    expect(console.warn).toHaveBeenCalledWith(
      "[Portaterm] WebGL renderer failed, using the DOM renderer for all future terminals",
    );
  });

  it("disposes the addon on context loss, repaints every row, and skips WebGL for later terminals", () => {
    const factory = makeFactory();
    factory.createTerminal("t1", "Terminal 1", CONFIG, true);
    expect(seen.contextLoss).toHaveLength(1);
    seen.log.length = 0;
    seen.contextLoss[0]();
    expect(seen.disposed).toBe(1);
    // Repainted after the dispose: the DOM renderer exists only once WebGL is gone.
    expect(seen.log).toEqual(["dispose webgl", "refresh"]);
    expect(seen.refreshes).toEqual([[0, 23]]);
    expect(console.warn).toHaveBeenCalledWith("[Portaterm] WebGL context lost, falling back to the DOM renderer");

    seen.log.length = 0;
    factory.createTerminal("t2", "Terminal 2", CONFIG, true);
    expect(seen.log).toEqual(["open"]);
  });

  it("a second context-loss callback for the same terminal neither disposes nor repaints again", () => {
    const factory = makeFactory();
    factory.createTerminal("t1", "Terminal 1", CONFIG, true);
    seen.contextLoss[0]();
    seen.contextLoss[0]();
    expect(seen.disposed).toBe(1);
    expect(seen.refreshes).toHaveLength(1);
  });
});

describe("TerminalFactory gpuAcceleration", () => {
  it("'off' keeps WebGL off for a new terminal, without touching the canvas", () => {
    makeFactory().createTerminal("t1", "Terminal 1", { ...CONFIG, gpuAcceleration: "off" }, true);
    expect(seen.log).toEqual(["open"]);
  });

  it("'auto' loads WebGL like an absent setting", () => {
    makeFactory().createTerminal("t1", "Terminal 1", { ...CONFIG, gpuAcceleration: "auto" }, true);
    expect(seen.log).toEqual(["open", "canvas font fix", "new WebglAddon", "loadAddon webgl"]);
  });

  it("a deferred terminal reads the setting from the current config when it is attached", () => {
    const current: Record<string, unknown> = { ...CONFIG, gpuAcceleration: "auto" };
    const factory = makeFactory(current);
    const instance = factory.createTerminal("t1", "Terminal 1", CONFIG, true, null, { deferOpen: true });
    current.gpuAcceleration = "off";
    factory.attachDeferredTerminal(instance);
    expect(seen.log).toEqual(["open"]);
  });

  it("switching to 'off' disposes every open terminal's WebGL renderer, repaints and refits it", () => {
    const current: Record<string, unknown> = { ...CONFIG };
    const factory = makeFactory(current);
    const a = factory.createTerminal("t1", "Terminal 1", CONFIG, true);
    const b = factory.createTerminal("t2", "Terminal 2", CONFIG, true);
    const fit = vi.spyOn(factory, "fitTerminal").mockImplementation(() => {});
    seen.log.length = 0;

    factory.applyConfig({ gpuAcceleration: "off" });

    expect(seen.log).toEqual(["dispose webgl", "refresh", "dispose webgl", "refresh"]);
    expect(fit.mock.calls.map(([instance]) => instance)).toEqual([a, b]);
    expect(current.gpuAcceleration).toBe("off");

    // A terminal created after the switch stays on the DOM renderer.
    seen.log.length = 0;
    factory.createTerminal("t3", "Terminal 3", current as never, true);
    expect(seen.log).toEqual(["open"]);
  });

  it("switching back to 'auto' reloads WebGL in place and refits", () => {
    const factory = makeFactory();
    const a = factory.createTerminal("t1", "Terminal 1", CONFIG, true);
    const fit = vi.spyOn(factory, "fitTerminal").mockImplementation(() => {});
    factory.applyConfig({ gpuAcceleration: "off" });
    seen.log.length = 0;
    fit.mockClear();

    factory.applyConfig({ gpuAcceleration: "auto" });

    expect(seen.log).toEqual(["canvas font fix", "new WebglAddon", "loadAddon webgl"]);
    expect(fit.mock.calls.map(([instance]) => instance)).toEqual([a]);
  });

  it("'auto' on a terminal that already has WebGL adds no second renderer and does not refit", () => {
    const factory = makeFactory();
    factory.createTerminal("t1", "Terminal 1", CONFIG, true);
    const fit = vi.spyOn(factory, "fitTerminal").mockImplementation(() => {});
    seen.log.length = 0;

    factory.applyConfig({ gpuAcceleration: "auto" });

    expect(seen.log).toEqual([]);
    expect(fit).not.toHaveBeenCalled();
  });

  it("'off' on a terminal without WebGL neither repaints nor refits", () => {
    const factory = makeFactory();
    factory.createTerminal("t1", "Terminal 1", { ...CONFIG, gpuAcceleration: "off" }, true);
    const fit = vi.spyOn(factory, "fitTerminal").mockImplementation(() => {});
    seen.log.length = 0;

    factory.applyConfig({ gpuAcceleration: "off" });

    expect(seen.log).toEqual([]);
    expect(fit).not.toHaveBeenCalled();
  });

  it("'auto' after WebGL failed in this webview stays on the DOM renderer and does not refit", () => {
    const factory = makeFactory();
    factory.createTerminal("t1", "Terminal 1", CONFIG, true);
    seen.contextLoss[0]();
    const fit = vi.spyOn(factory, "fitTerminal").mockImplementation(() => {});
    seen.log.length = 0;

    factory.applyConfig({ gpuAcceleration: "auto" });

    expect(seen.log).toEqual([]);
    expect(fit).not.toHaveBeenCalled();
  });

  it("leaves a deferred, not-yet-opened terminal alone until it is attached", () => {
    const current: Record<string, unknown> = { ...CONFIG };
    const factory = makeFactory(current);
    const instance = factory.createTerminal("t1", "Terminal 1", CONFIG, true, null, { deferOpen: true });
    const fit = vi.spyOn(factory, "fitTerminal").mockImplementation(() => {});

    factory.applyConfig({ gpuAcceleration: "auto" });
    expect(seen.log).toEqual([]);
    expect(fit).not.toHaveBeenCalled();

    factory.attachDeferredTerminal(instance);
    expect(seen.log).toEqual(["open", "canvas font fix", "new WebglAddon", "loadAddon webgl"]);
  });

  it("an update without gpuAcceleration leaves the renderer and the stored setting alone", () => {
    const current: Record<string, unknown> = { ...CONFIG, gpuAcceleration: "off" };
    const factory = makeFactory(current);
    factory.createTerminal("t1", "Terminal 1", current as never, true);
    vi.spyOn(factory, "fitTerminal").mockImplementation(() => {});
    seen.log.length = 0;

    factory.applyConfig({ cursorBlink: true });

    expect(seen.log).toEqual([]);
    expect(current.gpuAcceleration).toBe("off");
  });
});
