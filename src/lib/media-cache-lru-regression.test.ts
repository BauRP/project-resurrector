import {describe,expect,it,vi} from "vitest";
import {chooseProxyEvictions,clearPreviewCache} from "./media-cache";
import {readFileSync} from "node:fs";
describe("Persistent preview storage is LRU and never deletes originals",()=>{
 it("removes oldest entries until both quotas hold",()=>{
  const old=[{id:"a",size:40,touched:1},{id:"b",size:50,touched:2}];
  expect(chooseProxyEvictions(old,{id:"c",size:60,touched:3},100,3)).toEqual(["a","b"]);
 });
 it("retains recently read derived previews",()=>{
  const old=[{id:"a",size:40,touched:100},{id:"b",size:40,touched:2}];
  expect(chooseProxyEvictions(old,{id:"c",size:40,touched:200},80,2)).toEqual(["b"]);
 });
 it("keeps original videos in a different database",()=>{
  const s=readFileSync("src/lib/media-cache.ts","utf8");
  expect(s).toContain('"multicam-pov-preview-cache"');
  expect(s).not.toContain('"multicam-pov-media"');
 });
});
describe("Long waveform subtitle processing",()=>{
 it("does not pass a huge waveform as spread function arguments",()=>{
  const s=readFileSync("src/components/multicam/EditorPro.tsx","utf8");
  expect(s).not.toContain("Math.max(...m.peaks)");
  expect(s).toContain("idx%4096===0");
  expect(s).toContain('setSubState(blocks.length?"on":"off")');
 });
});

it("rolls back the first cache clear if the second clear throws synchronously", async () => {
  const staged: string[] = [];
  const abort = vi.fn(() => { staged.length = 0; });
  const tx = { abort, objectStore: (name: string) => ({
    clear: () => {
      if (name === "proxy-meta") throw new Error("InvalidStateError");
      staged.push(name);
    },
  }) };
  const db = { close: vi.fn(), transaction: () => tx };
  const request = { result: db, onsuccess: undefined as (() => void) | undefined };
  vi.stubGlobal("indexedDB", { open: () => {
    queueMicrotask(() => request.onsuccess?.());
    return request;
  } });
  const reset = vi.fn();
  window.addEventListener("multicam-preview-cache-cleared", reset);
  try {
    await expect(clearPreviewCache()).rejects.toThrow("InvalidStateError");
    expect(abort).toHaveBeenCalledOnce();
    expect(staged).toEqual([]);
    expect(db.close).toHaveBeenCalledOnce();
    expect(reset).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("multicam-preview-cache-cleared", reset);
    vi.unstubAllGlobals();
  }
});
