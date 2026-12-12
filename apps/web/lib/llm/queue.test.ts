import { describe, expect, it } from "vitest";
import { GenerationQueue, QueueAbortedError, QueueFullError } from "./queue";

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("GenerationQueue", () => {
  it("grants up to maxConcurrent slots immediately", async () => {
    const q = new GenerationQueue(2, 10);
    await q.acquire();
    await q.acquire();
    expect(q.stats).toEqual({ active: 2, waiting: 0 });
  });

  it("queues FIFO, reports positions, and hands slots over on release", async () => {
    const q = new GenerationQueue(1, 10);
    const r1 = await q.acquire();

    const positions: Record<string, number[]> = { a: [], b: [] };
    const order: string[] = [];
    const pa = q.acquire(undefined, (p) => positions.a!.push(p)).then((r) => (order.push("a"), r));
    const pb = q.acquire(undefined, (p) => positions.b!.push(p)).then((r) => (order.push("b"), r));
    expect(q.stats).toEqual({ active: 1, waiting: 2 });

    r1();
    const ra = await pa;
    await tick();
    expect(order).toEqual(["a"]);
    expect(positions.b).toEqual([2, 1]); // moved up when "a" got the slot

    ra();
    const rb = await pb;
    rb();
    expect(order).toEqual(["a", "b"]);
    expect(positions.a).toEqual([1]);
    expect(q.stats).toEqual({ active: 0, waiting: 0 });
  });

  it("ignores double release", async () => {
    const q = new GenerationQueue(1, 10);
    const r = await q.acquire();
    r();
    r();
    expect(q.stats.active).toBe(0);
  });

  it("removes an aborted waiter and updates positions behind it", async () => {
    const q = new GenerationQueue(1, 10);
    const r1 = await q.acquire();
    const ac = new AbortController();
    const posC: number[] = [];
    const pb = q.acquire(ac.signal);
    const pc = q.acquire(undefined, (p) => posC.push(p));

    ac.abort();
    await expect(pb).rejects.toBeInstanceOf(QueueAbortedError);
    expect(posC).toEqual([2, 1]);

    r1();
    const rc = await pc;
    rc();
    expect(q.stats).toEqual({ active: 0, waiting: 0 });
  });

  it("rejects when the waiting line is full", async () => {
    const q = new GenerationQueue(1, 1);
    await q.acquire();
    void q.acquire();
    await expect(q.acquire()).rejects.toBeInstanceOf(QueueFullError);
  });

  it("rejects immediately if already aborted", async () => {
    const q = new GenerationQueue(1, 1);
    await expect(q.acquire(AbortSignal.abort())).rejects.toBeInstanceOf(QueueAbortedError);
  });
});
