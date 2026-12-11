import { afterEach, describe, expect, it, vi } from "vitest";
import { observeEditorGeometry } from "./editor-geometry-observer";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("editor geometry measurement", () => {
  it("coalesces initial and repeated resize delivery and cancels late work on exit", () => {
    const callbacks: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window,"requestAnimationFrame").mockImplementation(cb => { callbacks.push(cb); return callbacks.length; });
    const cancel = vi.spyOn(window,"cancelAnimationFrame").mockImplementation(() => {});
    let deliver: (() => void) | undefined;
    const disconnect = vi.fn();
    const observe = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(cb: () => void) { deliver = cb; }
      observe = observe;
      disconnect = disconnect;
    });
    const measure = vi.fn();
    const element = document.createElement("div");
    const dispose = observeEditorGeometry([element,null],measure);
    expect(observe).toHaveBeenCalledWith(element);
    deliver?.(); deliver?.();
    expect(raf).toHaveBeenCalledTimes(1);
    expect(measure).not.toHaveBeenCalled();
    callbacks[0]?.(1);
    expect(measure).toHaveBeenCalledTimes(1);
    deliver?.(); deliver?.();
    expect(raf).toHaveBeenCalledTimes(2);
    dispose();
    expect(cancel).toHaveBeenCalledWith(2);
    expect(disconnect).toHaveBeenCalledOnce();
    callbacks[1]?.(2); deliver?.();
    expect(measure).toHaveBeenCalledTimes(1);
    expect(raf).toHaveBeenCalledTimes(2);
  });
  it("coalesces fallback window resize and removes both listeners", () => {
    vi.stubGlobal("ResizeObserver",undefined);
    const callbacks: FrameRequestCallback[] = [];
    vi.spyOn(window,"requestAnimationFrame").mockImplementation(cb => { callbacks.push(cb); return callbacks.length; });
    vi.spyOn(window,"cancelAnimationFrame").mockImplementation(() => {});
    const measure = vi.fn();
    const dispose = observeEditorGeometry([],measure);
    window.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new Event("orientationchange"));
    expect(callbacks).toHaveLength(1);
    callbacks[0]?.(1);
    expect(measure).toHaveBeenCalledOnce();
    dispose();
    window.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new Event("orientationchange"));
    expect(callbacks).toHaveLength(1);
  });
});
