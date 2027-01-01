// What Go has built in, made of Thread, Lock, Condition and Atomics.
import { cores, exitWith, extra } from "./harness.mjs";

const maxThreads = Number(process.env.MAX_THREADS);

export function needThreads(count) {
  if (count > maxThreads) exitWith({ unsupported: `needs ${count} live Threads, and --max-threads is ${maxThreads}` });
}

/** Calls `work(i)` on a Thread of its own for every i below `count`. At the limit, it joins the oldest first. */
export function threadPerItem(count, work) {
  if (count > maxThreads) extra.note = `at most ${maxThreads} of its ${count} Threads were unjoined at a time`;
  const threads = [];
  const results = [];
  for (let i = 0; i < count; i++) {
    if (i >= maxThreads) results.push(threads[i % maxThreads].join());
    threads[i % maxThreads] = new Thread(work, i);
  }
  for (let i = results.length; i < count; i++) results.push(threads[i % maxThreads].join());
  return results;
}

/** Starts `work(next)` once for each core. Every call of `next` returns another index. */
export function threadPerCore(work) {
  needThreads(cores);
  const counter = { value: 0 };
  const next = () => Atomics.add(counter, "value", 1);
  return Array.from({ length: cores }, () => new Thread(work, next));
}

export class Channel {
  lock = new Lock();
  notEmpty = new Condition();
  notFull = new Condition();
  head = 0;
  count = 0;
  isClosed = false;

  constructor(capacity) {
    this.items = new Array(capacity).fill(undefined);
  }

  send(item) {
    this.lock.hold(() => {
      while (this.count === this.items.length) this.notFull.wait(this.lock);
      this.items[(this.head + this.count++) % this.items.length] = item;
    });
    this.notEmpty.notify();
  }

  /** Returns undefined once the channel is closed and empty. */
  receive() {
    const received = this.lock.hold(() => {
      while (this.count === 0) {
        if (this.isClosed) return undefined;
        this.notEmpty.wait(this.lock);
      }
      const item = this.items[this.head];
      this.items[this.head] = undefined;
      this.head = (this.head + 1) % this.items.length;
      this.count--;
      return item;
    });
    this.notFull.notify();
    return received;
  }

  close() {
    this.lock.hold(() => (this.isClosed = true));
    this.notEmpty.notifyAll();
  }
}
