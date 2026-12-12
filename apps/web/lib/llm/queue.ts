/**
 * Global generation queue (build prompt §7: "a global queue sized to server
 * capacity"). A CPU box can only run 1–2 generations at once; extra requests
 * wait in FIFO order and are told their position ("You're in the queue, position N").
 *
 * The per-user limit (max 2 concurrent) needs accounts and lands in Phase 2.
 */

export class QueueFullError extends Error {
  constructor() {
    super("Generation queue is full");
    this.name = "QueueFullError";
  }
}

export class QueueAbortedError extends Error {
  constructor() {
    super("Left the queue (request aborted)");
    this.name = "QueueAbortedError";
  }
}

interface Waiter {
  grant: () => void;
  onPosition?: (position: number) => void;
}

export type Release = () => void;

export class GenerationQueue {
  private active = 0;
  private readonly waiters: Waiter[] = [];

  constructor(
    private readonly maxConcurrent: number,
    private readonly maxWaiting: number,
  ) {
    if (maxConcurrent < 1) throw new Error("maxConcurrent must be >= 1");
  }

  get stats() {
    return { active: this.active, waiting: this.waiters.length };
  }

  /**
   * Resolves with a release function once a slot is free. Call release exactly
   * once (extra calls are ignored). `onPosition` gets 1-based queue positions
   * while waiting, including updates as people ahead leave.
   */
  acquire(signal?: AbortSignal, onPosition?: (position: number) => void): Promise<Release> {
    if (signal?.aborted) return Promise.reject(new QueueAbortedError());

    if (this.active < this.maxConcurrent && this.waiters.length === 0) {
      this.active++;
      return Promise.resolve(this.makeRelease());
    }
    if (this.waiters.length >= this.maxWaiting) return Promise.reject(new QueueFullError());

    return new Promise<Release>((resolve, reject) => {
      const onAbort = () => {
        const i = this.waiters.indexOf(waiter);
        if (i !== -1) {
          this.waiters.splice(i, 1);
          this.announcePositions(i);
        }
        reject(new QueueAbortedError());
      };
      const waiter: Waiter = {
        onPosition,
        grant: () => {
          signal?.removeEventListener("abort", onAbort);
          resolve(this.makeRelease());
        },
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.waiters.push(waiter);
      onPosition?.(this.waiters.length);
    });
  }

  private makeRelease(): Release {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) {
        // Hand the slot straight to the next waiter (active count unchanged).
        next.grant();
        this.announcePositions(0);
      } else {
        this.active--;
      }
    };
  }

  /** Tell everyone from index `from` onwards their new position. */
  private announcePositions(from: number) {
    for (let i = from; i < this.waiters.length; i++) this.waiters[i]!.onPosition?.(i + 1);
  }
}
