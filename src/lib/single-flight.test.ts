import { describe, expect, it, vi, afterEach } from "vitest";
import { createSingleFlight, createBoundedRead } from "./single-flight";
import { bounded } from "./async";

afterEach(() => vi.useRealTimers());

describe("Astra: bound Camera2 Binder status traffic to a single native request", () => {
  it("shares a still-running native query across all waiting camera screens", async () => {
    let resolve!: (v: string) => void;
    const raw=vi.fn(() => new Promise<string>(r => { resolve=r; }));
    const query=createSingleFlight(raw);
    const a=query(), b=query(), c=query();
    expect(a).toBe(b); expect(b).toBe(c);
    await Promise.resolve();
    expect(raw).toHaveBeenCalledOnce();
    resolve("recording");
    expect(await a).toBe("recording");
    expect(await b).toBe("recording");
    expect(await c).toBe("recording");
    await Promise.resolve();
    const fresh=query();
    await Promise.resolve();
    expect(raw).toHaveBeenCalledTimes(2);
    resolve("idle");
    await expect(fresh).resolves.toBe("idle");
  });
  it("a timed-out caller does not start another native query until Android returns", async () => {
    vi.useFakeTimers();
    let resolve!: (v: string) => void;
    const raw=vi.fn(() => new Promise<string>(r => { resolve=r; }));
    const query=createSingleFlight(raw);
    const timeout=expect(bounded(query(), 100, "Camera2 status")).rejects.toThrow("timeout");
    await vi.advanceTimersByTimeAsync(100);
    await timeout;
    const later=query();
    expect(raw).toHaveBeenCalledOnce();
    resolve("idle");
    expect(await later).toBe("idle");
    const fresh=query();
    await Promise.resolve();
    expect(raw).toHaveBeenCalledTimes(2);
    resolve("idle");
    await expect(fresh).resolves.toBe("idle");
  });
  it("a failed Android bridge releases the lease for the next Activity", async () => {
    const raw=vi.fn().mockRejectedValueOnce(Error("Activity destroyed")).mockResolvedValueOnce("idle");
    const query=createSingleFlight<string>(raw);
    await expect(query()).rejects.toThrow("Activity destroyed");
    await expect(query()).resolves.toBe("idle");
    expect(raw).toHaveBeenCalledTimes(2);
  });
  it("also recovers if the native call throws synchronously", async () => {
    const raw=vi.fn().mockImplementationOnce(() => { throw Error("Native bridge missing"); })
      .mockResolvedValueOnce("ready");
    const query=createSingleFlight<string>(raw);
    await expect(query()).rejects.toThrow("Native bridge missing");
    await expect(query()).resolves.toBe("ready");
  });
});

describe("bounded read holds a real operation without attaching more observers", () => {
  it("reuses one timed-out outcome through repeated requests and recovers on a real response", async () => {
    vi.useFakeTimers();
    let resolve!: (value:number) => void;
    const raw = vi.fn(() => new Promise<number>(r => { resolve = r; }));
    const read = createBoundedRead(raw, 100);
    const first = read();
    expect(read()).toBe(first);
    await vi.advanceTimersByTimeAsync(100);
    expect(await first).toBeNull();
    for(let i=0;i<100;i++) expect(read()).toBe(first);
    expect(raw).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    resolve(4);
    await Promise.resolve();
    const next = read();
    expect(next).not.toBe(first);
    resolve(5);
    expect(await next).toBe(5);
    expect(raw).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("allows a fresh read after a late rejection or synchronous failure", async () => {
    vi.useFakeTimers();
    let reject!: (reason:Error) => void;
    const raw = vi.fn<() => Promise<number>>().mockImplementationOnce(() => new Promise((_,r) => { reject=r; }))
      .mockImplementationOnce(() => { throw Error("bridge unavailable"); }).mockResolvedValueOnce(7);
    const read = createBoundedRead(raw, 100);
    const first = read();
    await vi.advanceTimersByTimeAsync(100);
    expect(await first).toBeNull();
    reject(Error("late failure"));
    await Promise.resolve();
    expect(await read()).toBeNull();
    expect(await read()).toBe(7);
    expect(raw).toHaveBeenCalledTimes(3);
  });
});
