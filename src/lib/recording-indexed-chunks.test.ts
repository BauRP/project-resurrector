import { afterEach, describe, expect, it, vi } from "vitest";
import { RecordingIndexedChunks } from "./recording-indexed-chunks";
import { RecordingChunkSpool, RECORDING_COPY_BLOCK_BYTES } from "./recording-chunk-spool";

type Req = { result?: unknown; error?: Error | null; onupgradeneeded?: () => void; onsuccess?: () => void; onerror?: () => void; onblocked?: () => void };
type Tx = {
  oncomplete?: () => void; onabort?: () => void; onerror?: () => void;
  error: Error | null; objectStore: (_name: string) => {
    put: (value: Blob, key: string) => void;
    get: (key: string) => Req;
    delete: (key: string) => void;
  };
  abort: () => void;
};
function fakeIndexedDB() {
  const pieces = new Map<string, Blob>();
  const database = {
    objectStoreNames: { contains: (_name: string) => true },
    createObjectStore: (_name: string) => undefined,
    close: () => {},
    onversionchange: null as (() => void) | null,
    transaction: (_store: string, _mode: string): Tx => {
      let aborted = false;
      const reads: Array<() => void> = [];
      const changes: Array<() => void> = [];
      const tx: Tx = {
        error: null,
        objectStore: () => ({
          put: (value: Blob, key: string) => changes.push(() => pieces.set(key, value)),
          get: (key: string) => {
            const request: Req = {};
            reads.push(() => { request.result = pieces.get(key); request.onsuccess?.(); });
            return request;
          },
          delete: (key: string) => changes.push(() => pieces.delete(key)),
        }),
        abort: () => { aborted = true; tx.onabort?.(); },
      };
      queueMicrotask(() => {
        if (aborted) return;
        for (const action of changes) action();
        for (const action of reads) action();
        tx.oncomplete?.();
      });
      return tx;
    },
  };
  vi.stubGlobal("indexedDB", {
    open: (_name: string, _version: number): Req => {
      const request: Req = {};
      queueMicrotask(() => { request.result = database; request.onsuccess?.(); });
      return request;
    },
  });
  return pieces;
}
function readText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("legacy WebView IndexedDB MediaRecorder chunk spool", () => {
  it("stores, reads and removes each encoded piece in recording order", async () => {
    const pieces = fakeIndexedDB();
    const spool = new RecordingIndexedChunks("camera-1");
    await spool.append(new Blob(["first"]));
    await spool.append(new Blob(["middle"]));
    await spool.append(new Blob(["last"]));
    expect(pieces.size).toBe(3);
    const parts = await spool.materialize();
    expect(await readText(new Blob(parts))).toBe("firstmiddlelast");
    await spool.clearAfterSave();
    expect(pieces.size).toBe(0);
  });
  it("keeps independently identified camera spools separate", async () => {
    fakeIndexedDB();
    const one = new RecordingIndexedChunks("rear");
    const two = new RecordingIndexedChunks("front");
    await Promise.all([one.append(new Blob(["rear-1"])),two.append(new Blob(["front-1"]))]);
    expect(await readText(new Blob(await one.materialize()))).toBe("rear-1");
    expect(await readText(new Blob(await two.materialize()))).toBe("front-1");
  });
  it("automatically uses disk-backed pieces when OPFS is absent and cleans up after durable save", async () => {
    const pieces = fakeIndexedDB();
    vi.stubGlobal("navigator", {storage: undefined});
    const recording = new RecordingChunkSpool("legacy-phone");
    recording.append(new Blob(["one"]));
    recording.append(new Blob(["two"]));
    expect(pieces.size).toBe(0); // writes have not finished yet
    const result = await recording.finish("video/webm");
    expect(result.size).toBe(6);
    expect(await readText(result)).toBe("onetwo");
    expect(pieces.size).toBe(2);
    await recording.clearAfterSave();
    expect(pieces.size).toBe(0);
  });
  it("copies long OPFS recordings into bounded independent indexed blocks in order", async () => {
    const pieces = fakeIndexedDB();
    const first = "a".repeat(RECORDING_COPY_BLOCK_BYTES);
    const second = "tail";
    let removed = false;
    const temporary = new Blob([first, second]);
    vi.stubGlobal("navigator", {storage:{getDirectory:async()=>({
      getFileHandle:async()=>({
        createWritable:async()=>({write:async()=>{},close:async()=>{}}),
        getFile:async()=>{if(removed)throw Error("deleted");return temporary;},
      }),
      removeEntry:async()=>{removed=true;},
    })}});
    const spool=new RecordingChunkSpool("long-prefix");
    spool.append(temporary);
    const saved=await spool.finish("video/webm");
    expect(pieces.size).toBe(2);
    expect([...pieces.values()].map(block=>block.size)).toEqual([RECORDING_COPY_BLOCK_BYTES,second.length]);
    await spool.clearAfterSave();
    expect(removed).toBe(true);
    expect(pieces.size).toBe(0);
    expect(await readText(saved)).toBe(first+second);
  });
  it("rejects missing indexed chunks, including sparse array holes", async () => {
    const pieces=fakeIndexedDB();
    const recording=new RecordingIndexedChunks("missing");
    await recording.append(new Blob(["lost"]));
    pieces.clear();
    await expect(recording.materialize()).rejects.toThrow("Recorded chunk is missing");
  });
  it("falls back to memory safely if IndexedDB is unavailable", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const spool = new RecordingIndexedChunks("no-database");
    await expect(spool.append(new Blob(["a"]))).rejects.toThrow();
  });
});
