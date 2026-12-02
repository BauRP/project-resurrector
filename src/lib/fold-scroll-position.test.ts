import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { FoldScrollRestorer, flushFoldScrollWrites, readFoldScrollTop, saveFoldScrollTop } from "./fold-scroll-position";

const values = new Map<string,string>();
beforeEach(() => {
  flushFoldScrollWrites();
  values.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key:string) => values.get(key) ?? null,
    setItem: (key:string, value:string) => { values.set(key,value); },
  });
});
afterEach(() => { flushFoldScrollWrites(); vi.unstubAllGlobals(); });
const port=(top=0,height=1000,viewport=250) =>
  ({scrollTop:top,scrollHeight:height,clientHeight:viewport});

describe("fold/editor vertical scroll restoration", () => {
  it("never writes localStorage synchronously during scroll or tab navigation", () => {
    const writes = vi.spyOn(localStorage, "setItem");
    const el = port(0, 1800, 300);
    const restorer = new FoldScrollRestorer();
    restorer.activate("editor", el);
    restorer.enter("editor", el);
    el.scrollTop = 520;
    restorer.onScroll("editor", el);
    restorer.capture(el);
    restorer.pauseForTransition();
    restorer.activate("settings", el);
    expect(writes).not.toHaveBeenCalled();
    expect(readFoldScrollTop("editor")).toBe(520);
    flushFoldScrollWrites();
    expect(writes).toHaveBeenCalledWith("multicam-fold-scroll-v1:editor", "520");
    writes.mockRestore();
  });
  it("does not force a synchronous scroll-height layout during Settings activation", () => {
    let reads = 0;
    const el = port(0, 1000, 250);
    Object.defineProperty(el, "scrollHeight", {
      configurable: true, get: () => { reads++; return 1000; },
    });
    const restorer = new FoldScrollRestorer();
    restorer.activate("settings", el);
    expect(reads).toBe(0);
    restorer.enter("settings", el);
    // enter() is called after the first healthy paint; old navigation
    // activation must not force layout while retiring Camera surfaces.
  });
  it("preserves distinct editor and settings positions across tab transitions", () => {
    const port1=port(0,1000,250), restorer=new FoldScrollRestorer();
    restorer.activate("editor",port1);
    restorer.enter("editor",port1);
    port1.scrollTop=480;
    restorer.onScroll("editor",port1);
    expect(readFoldScrollTop("editor")).toBe(480);
    restorer.capture(port1);
    restorer.activate("settings",port1);
    restorer.enter("settings",port1);
    port1.scrollTop=160;
    restorer.onScroll("settings",port1);
    expect(readFoldScrollTop("settings")).toBe(160);
    restorer.capture(port1);
    restorer.activate("editor",port1);
    restorer.enter("editor",port1);
    expect(port1.scrollTop).toBe(480);
    expect(readFoldScrollTop("settings")).toBe(160);
  });
  it("waits for media library content rather than overwriting a restored position with zero", () => {
    expect(saveFoldScrollTop("editor",930)).toBe(true);
    const element=port(0,200,200);
    const restorer=new FoldScrollRestorer();
    restorer.activate("editor",element);
    restorer.enter("editor",element);
    expect(element.scrollTop).toBe(0);
    expect(restorer.pending("editor")).toBe(true);
    restorer.onScroll("editor",element);
    expect(readFoldScrollTop("editor")).toBe(930);
    element.scrollHeight=1800;
    restorer.retry("editor",element);
    expect(element.scrollTop).toBe(930);
    expect(restorer.pending("editor")).toBe(false);
    restorer.onScroll("editor",element);
    expect(readFoldScrollTop("editor")).toBe(930);
  });
  it("does not overwrite old editor scroll when tab exit animation briefly resets the container", () => {
    const el=port(0,1200,300);
    const restorer=new FoldScrollRestorer();
    restorer.activate("editor",el);
    restorer.enter("editor",el);
    el.scrollTop=735;
    restorer.onScroll("editor",el);
    restorer.capture(el);
    restorer.pauseForTransition();
    el.scrollTop=0; // DOM now contains the incoming settings tab
    restorer.onScroll("editor",el);
    expect(readFoldScrollTop("editor")).toBe(735);
    restorer.activate("settings",el);
    restorer.enter("settings",el);
    expect(readFoldScrollTop("editor")).toBe(735);
  });
  it("clamps to available scroll while waiting and user input cancels delayed restoration", () => {
    saveFoldScrollTop("editor",1500);
    const el=port(0,700,200);
    const restorer=new FoldScrollRestorer();
    restorer.activate("editor",el);
    restorer.enter("editor",el);
    expect(el.scrollTop).toBe(500);
    expect(restorer.pending("editor")).toBe(true);
    el.scrollTop=25;
    restorer.onScroll("editor",el);
    expect(restorer.pending("editor")).toBe(false);
    expect(readFoldScrollTop("editor")).toBe(25);
    el.scrollHeight=2500;
    restorer.retry("editor",el);
    expect(el.scrollTop).toBe(25);
  });
  it("restores editor scroll after tablet rotation expands height but not content",()=>{
    const el=port(0,1500,300), restorer=new FoldScrollRestorer();
    restorer.activate("editor",el);restorer.enter("editor",el);
    el.scrollTop=1100;restorer.onScroll("editor",el);
    expect(readFoldScrollTop("editor")).toBe(1100);
    el.clientHeight=650;el.scrollTop=850;
    restorer.onScroll("editor",el); // browser auto-clamp before ResizeObserver
    expect(restorer.pending("editor")).toBe(true);
    expect(readFoldScrollTop("editor")).toBe(1100);
    restorer.onViewportReflow("editor",el);
    el.clientHeight=300;restorer.onViewportReflow("editor",el);
    expect(el.scrollTop).toBe(1100);
    expect(restorer.pending("editor")).toBe(false);
  });
  it("allows a real Settings scroll gesture to replace a pending rotation restore",()=>{
    const el=port(0,1600,300),restorer=new FoldScrollRestorer();
    restorer.activate("settings",el);restorer.enter("settings",el);
    el.scrollTop=1200;restorer.onScroll("settings",el);
    el.clientHeight=700;el.scrollTop=900;
    restorer.onViewportReflow("settings",el);
    expect(restorer.pending("settings")).toBe(true);
    el.scrollTop=320;restorer.onScroll("settings",el);
    expect(restorer.pending("settings")).toBe(false);
    expect(readFoldScrollTop("settings")).toBe(320);
    el.clientHeight=300;restorer.onViewportReflow("settings",el);
    expect(el.scrollTop).toBe(320);
  });
  it("preserves the editor position when fold reflow temporarily collapses scroll height", () => {
    const el=port(0,1800,300);
    const restorer=new FoldScrollRestorer();
    restorer.activate("editor",el);
    restorer.enter("editor",el);
    el.scrollTop=890;
    restorer.onScroll("editor",el);
    expect(readFoldScrollTop("editor")).toBe(890);
    el.scrollHeight=300;
    el.scrollTop=0; // Browser auto-clamps after a fold layout collapse.
    restorer.onViewportReflow("editor",el);
    expect(restorer.pending("editor")).toBe(true);
    restorer.onScroll("editor",el);
    expect(readFoldScrollTop("editor")).toBe(890);
    el.scrollHeight=1900;
    restorer.onViewportReflow("editor",el);
    expect(el.scrollTop).toBe(890);
    expect(restorer.pending("editor")).toBe(false);
  });
  it("detects an auto-clamped scroll event even before ResizeObserver fires", () => {
    const el=port(0,1500,300),restorer=new FoldScrollRestorer();
    restorer.activate("settings",el);
    restorer.enter("settings",el);
    el.scrollTop=650;
    restorer.onScroll("settings",el);
    el.scrollHeight=300;
    el.scrollTop=0;
    restorer.onScroll("settings",el);
    expect(readFoldScrollTop("settings")).toBe(650);
    expect(restorer.pending("settings")).toBe(true);
    el.scrollHeight=2000;
    restorer.onViewportReflow("settings",el);
    expect(el.scrollTop).toBe(650);
  });
  it("coalesces rapid scroll writes while retaining the final position on navigation", () => {
    const writes = vi.spyOn(localStorage, "setItem");
    const element = port(0,20000,400);
    const restorer = new FoldScrollRestorer();
    restorer.activate("settings",element);
    restorer.enter("settings",element);
    for(let i=1;i<=400;i++) {
      element.scrollTop=i;
      restorer.onScroll("settings",element);
    }
    expect(writes.mock.calls.length).toBeLessThan(12);
    restorer.capture(element);
    expect(readFoldScrollTop("settings")).toBe(400);
    restorer.pauseForTransition();
    restorer.activate("camera",element);
    expect(writes.mock.calls.length).toBeLessThan(15);
    writes.mockRestore();
  });
  it("does not force repeat DOM scroll writes while 100 editor layout notifications arrive", () => {
    saveFoldScrollTop("editor", 520);
    const element = port(0, 1800, 300);
    let current = 0;
    const writes = vi.fn((value: number) => { current = value; });
    Object.defineProperty(element, "scrollTop", {
      get: () => current, set: writes, configurable: true,
    });
    const restorer = new FoldScrollRestorer();
    restorer.activate("editor", element);
    restorer.enter("editor", element);
    expect(current).toBe(520);
    expect(writes).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 100; i++) restorer.onViewportReflow("editor", element);
    expect(writes).toHaveBeenCalledTimes(1);
  });
  it("coalesces both editor ResizeObserver and DOM MutationObserver in one animation frame", () => {
    const code = readFileSync("src/components/multicam/MulticamApp.tsx", "utf8");
    expect(code).toContain("const scheduleEditorReflow = () => {");
    expect(code).toContain("if (editorReflowFrame) return;");
    expect(code).toContain("editorReflowFrame = window.requestAnimationFrame(");
    expect(code).toContain("new ResizeObserver(scheduleEditorReflow)");
    expect(code).toContain("new MutationObserver(scheduleEditorReflow)");
    expect(code).toContain("window.cancelAnimationFrame(editorReflowFrame)");
  });
  it("refuses corrupted, oversized, impossible, and camera-only scroll state", () => {
    expect(saveFoldScrollTop("camera",200)).toBe(false);
    expect(saveFoldScrollTop("editor",-1)).toBe(false);
    expect(saveFoldScrollTop("editor",Number.NaN)).toBe(false);
    expect(saveFoldScrollTop("settings",11_000_000)).toBe(false);
    values.set("multicam-fold-scroll-v1:editor","Infinity");
    expect(readFoldScrollTop("editor")).toBeNull();
    values.set("multicam-fold-scroll-v1:editor","9".repeat(300));
    expect(readFoldScrollTop("editor")).toBeNull();
    values.set("multicam-fold-scroll-v1:editor","250.75");
    expect(readFoldScrollTop("editor")).toBe(250.75);
  });
  it("is wired into actual tab navigation and observes changing panel height", () => {
    const code=readFileSync("src/components/multicam/MulticamApp.tsx","utf8");
    expect(code).toContain("scrollRestorer.current.onScroll(tab, event.currentTarget)");
    expect(code).toContain("restorer.activate(tab, port)");
    expect(code).toContain("restorer.enter(tab, port)");
    expect(code).toContain("captureTabScroll();");
    expect(code).toContain("observer.observe(port)");
    expect(code).toContain('window.addEventListener("pagehide", onPageHide)');
  });
});

describe("rotation followed by immediate tab departure",()=>{
  it("does not persist the browser-clamped endpoint before resize observers run",()=>{
    const el=port(0,1500,300),restorer=new FoldScrollRestorer();
    restorer.activate("editor",el);restorer.enter("editor",el);
    el.scrollTop=1100;restorer.onScroll("editor",el);
    el.clientHeight=650;el.scrollTop=850;
    restorer.capture(el); // navigation/pagehide before observer notification
    flushFoldScrollWrites();
    expect(readFoldScrollTop("editor")).toBe(1100);
    expect(restorer.pending("editor")).toBe(true);
    el.clientHeight=300;restorer.onViewportReflow("editor",el);
    expect(el.scrollTop).toBe(1100);
  });
});


it("retains the editor anchor when Android briefly reports a detached zero-size window",()=>{
 const el=port(0,1500,300),restorer=new FoldScrollRestorer();
 restorer.activate("editor",el);restorer.enter("editor",el);
 el.scrollTop=800;restorer.onScroll("editor",el);
 el.clientHeight=0;el.scrollHeight=0;el.scrollTop=0;
 restorer.onScroll("editor",el);restorer.onViewportReflow("editor",el);restorer.capture(el);
 flushFoldScrollWrites();expect(readFoldScrollTop("editor")).toBe(800);
 expect(restorer.pending("editor")).toBe(true);
 el.clientHeight=300;el.scrollHeight=1500;restorer.onViewportReflow("editor",el);
 expect(el.scrollTop).toBe(800);expect(restorer.pending("editor")).toBe(false);
});


it("saves the latest coalesced scroll anchor if rotation and pagehide happen before the timer",()=>{
 const el=port(0,1500,300),r=new FoldScrollRestorer();r.activate("editor",el);r.enter("editor",el);
 el.scrollTop=600;r.onScroll("editor",el);el.scrollTop=810;r.onScroll("editor",el);
 el.clientHeight=0;el.scrollHeight=0;el.scrollTop=0;r.onViewportReflow("editor",el);r.capture(el);
 flushFoldScrollWrites();expect(readFoldScrollTop("editor")).toBe(810);
 expect(r.pending("editor")).toBe(true);el.clientHeight=300;el.scrollHeight=1500;r.onViewportReflow("editor",el);expect(el.scrollTop).toBe(810);
});
