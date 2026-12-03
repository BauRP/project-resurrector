import { resolveTimelineZoom } from "./timeline";
import { describe, expect, it, vi } from "vitest";
import { timelineAnchorFromScroll, scrollForTimelineAnchor, saveTimelineAnchor, readTimelineAnchor, isTimelineReflowScroll } from "./editor-timeline-anchor";

describe("timeline scroll restoration across fold and orientation", () => {
  it("restores the same content time after a zoom or viewport change", () => {
    const anchor=timelineAnchorFromScroll(1200,20);
    expect(anchor).toBe(60);
    expect(scrollForTimelineAnchor(anchor,10,300,2000)).toBe(600);
    expect(scrollForTimelineAnchor(anchor,20,400,1000)).toBe(600);
  });
  it("clamps a previously visible section when the new viewport is shorter or wider", () => {
    expect(scrollForTimelineAnchor(80,20,600,900)).toBe(300);
    expect(scrollForTimelineAnchor(80,20,1200,900)).toBe(0);
  });
  it("does not persist NaN, negative offsets, invalid zoom or corrupted storage", () => {
    expect(timelineAnchorFromScroll(Number.NaN,5)).toBeNull();
    expect(timelineAnchorFromScroll(50,0)).toBeNull();
    expect(scrollForTimelineAnchor(15,Number.NaN,200,500)).toBe(0);
    const values=new Map<string,string>();
    vi.stubGlobal("localStorage",{
      getItem:(k:string)=>values.get(k)??null,
      setItem:(k:string,v:string)=>{values.set(k,v);},
    });
    try {
      expect(saveTimelineAnchor(780,13)).toBe(true);
      expect(readTimelineAnchor()).toBe(60);
      expect(saveTimelineAnchor(-1,13)).toBe(false);
      values.set("multicam-editor-timeline-anchor-v1","Infinity");
      expect(readTimelineAnchor()).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });
});

it("keeps the intended time when a wider tablet temporarily clamps the position",()=>{
 const anchor=timelineAnchorFromScroll(1600,20);
 const wide=scrollForTimelineAnchor(anchor,20,1400,1800);
 expect(wide).toBe(400);
 expect(scrollForTimelineAnchor(anchor,10,500,1600)).toBe(800);
 expect(scrollForTimelineAnchor(anchor,20,500,2500)).toBe(1600);
});

it("returns to the user's manual scale after a temporary wider tablet or fold viewport",()=>{
 expect(resolveTimelineZoom(32,16)).toBe(32);
 expect(resolveTimelineZoom(32,64)).toBe(64);
 expect(resolveTimelineZoom(32,16)).toBe(32);
 expect(resolveTimelineZoom(null,64)).toBe(64);
 expect(resolveTimelineZoom(700,16)).toBe(600);
 expect(resolveTimelineZoom(NaN,16)).toBe(16);
});

it("ignores automatic endpoint scroll before ResizeObserver, but allows a deliberate scroll in stable geometry",()=>{
 const old={width:500,scrollWidth:2500,left:1600,zoom:20};
 expect(isTimelineReflowScroll(old,{width:1400,scrollWidth:1800,left:400,zoom:20})).toBe(true);
 expect(isTimelineReflowScroll(old,{width:0,scrollWidth:0,left:0,zoom:20})).toBe(true);
 expect(isTimelineReflowScroll(old,{width:500,scrollWidth:2500,left:0,zoom:20})).toBe(false);
 expect(isTimelineReflowScroll(old,{width:1400,scrollWidth:1800,left:200,zoom:20})).toBe(false);
 expect(isTimelineReflowScroll(old,{width:1400,scrollWidth:1800,left:400,zoom:10})).toBe(true);
 expect(scrollForTimelineAnchor(timelineAnchorFromScroll(old.left,old.zoom),20,500,2500)).toBe(1600);
});
