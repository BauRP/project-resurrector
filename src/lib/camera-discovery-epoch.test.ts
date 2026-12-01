import {createCameraDiscoveryQueue,uniqueWebViewVideoDevices} from "./camera-discovery-epoch";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { CameraDiscoveryEpoch } from "./camera-discovery-epoch";

describe("camera discovery after fold, hotplug and permission changes", () => {
  it("discards a slower, older camera list even if it resolves last", async () => {
    const discovery = new CameraDiscoveryEpoch();
    let resolveOld!: (value: string[]) => void;
    let resolveNew!: (value: string[]) => void;
    const previous = new Promise<string[]>(resolve => { resolveOld = resolve; });
    const next = new Promise<string[]>(resolve => { resolveNew = resolve; });
    const visible: string[][] = [];
    const oldEpoch=discovery.begin();
    const first=previous.then(list => { if(discovery.valid(oldEpoch)) visible.push(list); });
    const nextEpoch=discovery.begin();
    const latest=next.then(list => { if(discovery.valid(nextEpoch)) visible.push(list); });
    resolveNew(["front","ultrawide"]); await latest;
    resolveOld(["unplugged-camera"]); await first;
    expect(visible).toEqual([["front","ultrawide"]]);
  });
  it("invalidates all pending Camera2 and WebView queries when Activity is destroyed", () => {
    const discovery=new CameraDiscoveryEpoch();
    const revision=discovery.begin();
    discovery.invalidate();
    expect(discovery.valid(revision)).toBe(false);
    expect(discovery.valid(discovery.begin())).toBe(true);
  });
  it("the real diagnostic panel invalidates both enumerations and cancels dual capture on devicechange", () => {
    const code=readFileSync("src/components/multicam/CameraDiagnostics.tsx","utf8");
    expect(code).toContain("const webDiscovery = createCameraDiscoveryQueue(");
    expect(code).toContain("const nativeDiscovery = createCameraDiscoveryQueue(");
    expect(code).toContain("webDiscovery.dispose(); nativeDiscovery.dispose()");
    expect(code).toContain("dualJob.current?.abort()");
    expect(code).toContain("setNativeCameras(result.cameras)");
    expect(code).toContain("setDevices(uniqueWebViewVideoDevices(all))");
  });
});

it("coalesces camera availability bursts and discards the older profile list",async()=>{
 const pending:Array<(value:string[])=>void>=[];
 const seen:string[][]=[];
 const queue=createCameraDiscoveryQueue(()=>new Promise<string[]>(resolve=>pending.push(resolve)),value=>seen.push(value),()=>{});
 queue.refresh();queue.refresh();queue.refresh();
 expect(pending).toHaveLength(1);
 pending[0]!(["old"]);await Promise.resolve();
 expect(seen).toEqual([]);expect(pending).toHaveLength(2);
 pending[1]!(["new"]);await Promise.resolve();
 expect(seen).toEqual([["new"]]);
 queue.refresh();queue.dispose();
 pending[2]!(["stale"]);await Promise.resolve();
 expect(seen).toEqual([["new"]]);
 queue.refresh();expect(pending).toHaveLength(3);
});


it("does not offer hidden, repeated or audio device IDs as separate WebView cameras",()=>{
 const rear={kind:"videoinput",deviceId:"rear",label:"Rear"},front={kind:"videoinput",deviceId:"front",label:"Front"};
 expect(uniqueWebViewVideoDevices([rear,front,{...rear,label:"conflicting"},{kind:"audioinput",deviceId:"front",label:"Microphone"},{...rear,deviceId:""}])).toEqual([front]);
});


it("recovers from a silent catalogue request without publishing its late result",async()=>{
 vi.useFakeTimers();
 try{
  const pending:Array<(value:string[])=>void>=[],seen:string[][]=[],failed=vi.fn();
  const queue=createCameraDiscoveryQueue(()=>new Promise<string[]>(resolve=>pending.push(resolve)),value=>seen.push(value),failed,100);
  queue.refresh();
  await vi.advanceTimersByTimeAsync(101);
  expect(failed).toHaveBeenCalledTimes(1);
  queue.refresh();
  pending[1]!(["fresh"]);await vi.advanceTimersByTimeAsync(0);
  pending[0]!(["obsolete"]);await vi.advanceTimersByTimeAsync(0);
  expect(seen).toEqual([["fresh"]]);queue.dispose();
 }finally{vi.useRealTimers();}
});
