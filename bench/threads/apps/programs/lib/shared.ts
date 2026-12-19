import { heapStats } from "bun:jsc";
import { readdirSync, readFileSync } from "node:fs";

const duration = Number(process.argv[2] ?? 1) * 1000;
const loops = { count: 0 };

/** Round numbers until the time is up. The first such loop of a process prints the samples that run.mjs judges. */
export async function* rounds() {
  const takesSamples = Atomics.add(loops, "count", 1) === 0;
  for (let round = 0, nextSample = 0, samples = 0; round === 0 || performance.now() < duration; round++) {
    yield round;
    if (!takesSamples || performance.now() < nextSample) continue;
    nextSample += duration / 40;
    // What a finalizer releases in a task goes with the next collection.
    for (let i = 0; i < 3; i++) {
      await Bun.sleep(5);
      Bun.gc(true);
    }
    // Idle native threads free their garbage a little later. Only the lowest samples count, so not all have to wait.
    if (samples++ % 3 === 0) await Bun.sleep(400);
    const status = readFileSync("/proc/self/status", "latin1");
    const field = (name: string) => parseInt(status.split(name + ":")[1]);
    const megabytes = (field("RssAnon") + field("RssShmem") + field("VmSwap")) >> 10;
    console.log(
      "sample",
      JSON.stringify({
        round,
        megabytes,
        objects: heapStats().objectCount,
        descriptors: readdirSync("/proc/self/fd").length,
        nativeThreads: field("Threads"),
      }),
    );
  }
}

export function eq(a: unknown, b: unknown, what = ""): void {
  if (a !== b) throw new Error(`FAIL ${what}: got ${String(a)}, want ${String(b)}`);
}
export function ok(a: unknown, what = ""): void {
  if (!a) throw new Error(`FAIL ${what}`);
}

export const range = (n: number) => Array.from({ length: n }, (_, i) => i);
export const par = <T>(n: number, f: (i: number) => T) => Promise.all(range(n).map(i => new Thread(f, i).asyncJoin()));

/** One-shot value. get() continues on the caller's thread. */
export class Future<T> {
  state = 0;
  value: T | undefined = undefined;
  error: unknown = undefined;
  resolve(v: T) {
    this.value = v;
    Atomics.store(this as Future<T>, "state", 1);
    Atomics.notify(this as Future<T>, "state");
  }
  reject(e: unknown) {
    this.error = e;
    Atomics.store(this as Future<T>, "state", 2);
    Atomics.notify(this as Future<T>, "state");
  }
  async get(): Promise<T> {
    while (Atomics.load(this as Future<T>, "state") === 0) await Atomics.waitAsync(this as Future<T>, "state", 0).value;
    if (this.state === 2) throw this.error;
    return this.value as T;
  }
  getSync(): T {
    while (Atomics.load(this as Future<T>, "state") === 0) Atomics.wait(this as Future<T>, "state", 0);
    if (this.state === 2) throw this.error;
    return this.value as T;
  }
}

export class Channel<T> {
  #lock = new Lock();
  #notEmpty = new Condition();
  #notFull = new Condition();
  #items: T[] = [];
  #closed = false;
  #cap: number;
  constructor(cap = Infinity) {
    this.#cap = cap;
  }
  sendSync(v: T) {
    this.#lock.hold(() => {
      while (this.#items.length >= this.#cap) this.#notFull.wait(this.#lock);
      this.#items.push(v);
      this.#notEmpty.notify();
    });
  }
  recvSync(): T | undefined {
    return this.#lock.hold(() => {
      while (!this.#items.length && !this.#closed) this.#notEmpty.wait(this.#lock);
      const v = this.#items.shift();
      this.#notFull.notify();
      return v;
    });
  }
  closeSync() {
    this.#lock.hold(() => {
      this.#closed = true;
      this.#notEmpty.notifyAll();
    });
  }
  async send(v: T) {
    let release = await this.#lock.asyncHold();
    try {
      while (this.#items.length >= this.#cap) release = await this.#notFull.asyncWait(this.#lock);
      this.#items.push(v);
      this.#notEmpty.notify();
    } finally {
      release();
    }
  }
  async recv(): Promise<T | undefined> {
    let release = await this.#lock.asyncHold();
    try {
      while (!this.#items.length && !this.#closed) release = await this.#notEmpty.asyncWait(this.#lock);
      const v = this.#items.shift();
      this.#notFull.notify();
      return v;
    } finally {
      release();
    }
  }
  close() {
    return this.#lock.asyncHold(() => {
      this.#closed = true;
      this.#notEmpty.notifyAll();
    });
  }
  async *[Symbol.asyncIterator]() {
    for (let v; (v = await this.recv()) !== undefined;) yield v as T;
  }
}

export class Pool {
  #q = new Channel<() => void>();
  #threads: Thread[];
  constructor(n: number) {
    this.#threads = range(n).map(
      () =>
        new Thread(() => {
          for (let j; (j = this.#q.recvSync());) j();
        }),
    );
  }
  run<T>(fn: () => T): Promise<T> {
    const f = new Future<T>();
    this.#q.sendSync(() => {
      try {
        f.resolve(fn());
      } catch (e) {
        f.reject(e);
      }
    });
    return f.get();
  }
  async [Symbol.asyncDispose]() {
    this.#q.closeSync();
    await Promise.all(this.#threads.map(t => t.asyncJoin()));
  }
}

export class AsyncPool {
  #q = new Channel<() => Promise<void>>();
  #threads: Thread[];
  constructor(n: number) {
    this.#threads = range(n).map(
      () =>
        new Thread(async () => {
          for await (const j of this.#q) await j();
        }),
    );
  }
  async run<T>(fn: () => T | Promise<T>): Promise<T> {
    const f = new Future<T>();
    await this.#q.send(async () => {
      try {
        f.resolve(await fn());
      } catch (e) {
        f.reject(e);
      }
    });
    return f.get();
  }
  async [Symbol.asyncDispose]() {
    await this.#q.close();
    await Promise.all(this.#threads.map(t => t.asyncJoin()));
  }
}
