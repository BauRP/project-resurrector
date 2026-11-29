import { afterEach, describe, expect, it, vi } from "vitest";
import { scheduleAfterPaintTask, scheduleAfterResponsivePaint } from "./after-paint-task";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Android WebView non-blocking deferred persistence", () => {
  it("does not do synchronous storage work in the navigation task or first frame", () => {
    vi.useFakeTimers();
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const task = vi.fn();
    scheduleAfterPaintTask(task);
    expect(task).not.toHaveBeenCalled();
    frames.shift()?.(16);
    expect(task).not.toHaveBeenCalled();
    frames.shift()?.(32);
    expect(task).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(task).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1000);
    expect(task).toHaveBeenCalledOnce();
  });

  it("persists once when Android WebView suppresses all animation frames", () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", vi.fn(() => 99));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const task = vi.fn();
    scheduleAfterPaintTask(task, 90);
    vi.advanceTimersByTime(89);
    expect(task).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(task).toHaveBeenCalledOnce();
  });

  it("cancels a stale editor snapshot without touching storage", () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", vi.fn(() => 22));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const task = vi.fn();
    const cancel = scheduleAfterPaintTask(task);
    cancel();
    vi.runAllTimers();
    expect(task).not.toHaveBeenCalled();
  });
});

describe("Astra hidden Android WebView startup", () => {
  it("does not mount a heavy camera panel in background, but resumes on visible frames", () => {
    vi.useFakeTimers();
    let hidden = true;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const task = vi.fn();
    const cancel = scheduleAfterResponsivePaint(task, {
      stableFrames: 3, maxFrameGapMs: 350, backgroundFallbackMs: 40, visibleOnly: true,
    });
    vi.advanceTimersByTime(500);
    expect(task).not.toHaveBeenCalled();
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    frames.shift()?.(1); // cancelled hidden frame delivered late, not fresh cadence
    frames.shift()?.(10);
    frames.shift()?.(26);
    frames.shift()?.(42);
    vi.advanceTimersByTime(0);
    expect(task).toHaveBeenCalledOnce();
    cancel();
  });

  it("allows real responsive frames when emulator wrongly reports a hidden WebView", () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const task = vi.fn();
    const cancel = scheduleAfterResponsivePaint(task, {
      visibleOnly: true, stableFrames: 3, maxFrameGapMs: 350, backgroundFallbackMs: 40,
    });
    // A falsely-hidden WebView can still paint with a working RAF cadence.
    frames.shift()?.(10);
    frames.shift()?.(26);
    frames.shift()?.(42);
    vi.advanceTimersByTime(0);
    expect(task).toHaveBeenCalledOnce();
    cancel();
  });

  it("does not load the heavy screen from a background timer with stalled RAF", () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    vi.stubGlobal("requestAnimationFrame", vi.fn(() => 91));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const task = vi.fn();
    const cancel = scheduleAfterResponsivePaint(task, {
      visibleOnly: true, backgroundFallbackMs: 20,
    });
    vi.advanceTimersByTime(500);
    expect(task).not.toHaveBeenCalled();
    cancel();
  });

  it("does not accumulate fallback timers in a hidden WebView without RAF", () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    vi.stubGlobal("requestAnimationFrame", undefined);
    const task = vi.fn();
    const cancel = scheduleAfterResponsivePaint(task, {
      visibleOnly: true, backgroundFallbackMs: 30,
    });
    vi.advanceTimersByTime(2000);
    expect(task).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    cancel();
  });

  it("does not mount heavy panels if no-RAF WebView hides after its foreground timer started", () => {
    vi.useFakeTimers();
    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    vi.stubGlobal("requestAnimationFrame", undefined);
    const task = vi.fn();
    const cancel = scheduleAfterResponsivePaint(task, {
      visibleOnly: true, backgroundFallbackMs: 30,
    });
    // Android may suppress a visibilitychange event during Activity pause.
    hidden = true;
    vi.advanceTimersByTime(100);
    expect(task).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    // The next genuine foreground event resumes the ordinary bounded timer.
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(30);
    expect(task).toHaveBeenCalledOnce();
    cancel();
  });

  it("never fires a cancelled camera load after coming back from background", () => {
    vi.useFakeTimers();
    let hidden = true;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    const task = vi.fn();
    const cancel = scheduleAfterResponsivePaint(task, {
      visibleOnly: true, backgroundFallbackMs: 40,
    });
    cancel();
    vi.advanceTimersByTime(400);
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    vi.runOnlyPendingTimers();
    expect(task).not.toHaveBeenCalled();
  });
});

describe("Astra renderer stability threshold",()=>{
 it("requires fresh cadence after visibility changes before mounting a heavy screen",()=>{
  vi.useFakeTimers();
  let hidden=false;
  vi.spyOn(document,"hidden","get").mockImplementation(()=>hidden);
  const frames:FrameRequestCallback[]=[];
  vi.stubGlobal("requestAnimationFrame",(cb:FrameRequestCallback)=>{frames.push(cb);return frames.length;});
  vi.stubGlobal("cancelAnimationFrame",vi.fn());
  const task=vi.fn();
  const cancel=scheduleAfterResponsivePaint(task,{stableFrames:3,maxFrameGapMs:100,visibleOnly:true});
  frames.shift()?.(10);frames.shift()?.(26);frames.shift()?.(42);
  hidden=true;document.dispatchEvent(new Event("visibilitychange"));
  frames.shift()?.(58);vi.advanceTimersByTime(0);
  expect(task).not.toHaveBeenCalled();
  frames.shift()?.(74);frames.shift()?.(90);vi.advanceTimersByTime(0);
  expect(task).toHaveBeenCalledOnce();
  cancel();
 });
 it("requires consecutive animation frames within the configured cadence",()=>{
  vi.useFakeTimers();
  const frames:FrameRequestCallback[]=[];
  vi.stubGlobal("requestAnimationFrame",(callback:FrameRequestCallback)=>{frames.push(callback);return frames.length;});
  vi.stubGlobal("cancelAnimationFrame",vi.fn());
  const task=vi.fn();
  scheduleAfterResponsivePaint(task,{stableFrames:3,maxFrameGapMs:100,backgroundFallbackMs:1000,visibleOnly:true});
  frames.shift()?.(10);
  frames.shift()?.(150);
  frames.shift()?.(170);
  expect(task).not.toHaveBeenCalled();
  frames.shift()?.(190);
  vi.advanceTimersByTime(0);
  expect(task).toHaveBeenCalledOnce();
 });
});


it("ignores a cancelled frame delivered after a new visibility generation",()=>{
 vi.useFakeTimers();
 let hidden=false;
 vi.spyOn(document,"hidden","get").mockImplementation(()=>hidden);
 const frames:FrameRequestCallback[]=[];
 vi.stubGlobal("requestAnimationFrame",(cb:FrameRequestCallback)=>{frames.push(cb);return frames.length;});
 vi.stubGlobal("cancelAnimationFrame",vi.fn());
 const task=vi.fn();
 const cancel=scheduleAfterResponsivePaint(task,{visibleOnly:true,stableFrames:2,maxFrameGapMs:100});
 const stale=frames.shift();
 hidden=true;document.dispatchEvent(new Event("visibilitychange"));
 stale?.(10);
 frames.shift()?.(20);vi.advanceTimersByTime(0);
 expect(task).not.toHaveBeenCalled();
 frames.shift()?.(30);vi.advanceTimersByTime(0);
 expect(task).toHaveBeenCalledOnce();cancel();
});
