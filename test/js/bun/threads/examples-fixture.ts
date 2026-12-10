/// <reference path="../../../../packages/bun-types/threads.d.ts" />
import { AsyncLocalStorage } from "node:async_hooks";

function spawn<T>(count: number, fn: (index: number) => T) {
  return Array.from({ length: count }, (_, index) => new Thread(fn, index));
}

function thrownBy(fn: () => unknown) {
  try {
    fn();
  } catch (error) {
    return error;
  }
}

class Thing {
  #name: string;
  constructor(name: string) {
    this.#name = name;
  }
  process() {
    return `processed ${this.#name}`;
  }
}

const examples: Record<string, () => unknown> = {
  async "call"() {
    const thread = new Thread((a, b) => ({ sum: a + b, self: Thread.current }), 1, 2);
    const result = thread.join();
    return [
      result.sum,
      result.self === thread,
      result === (await thread.asyncJoin()),
      Thread.current.id,
      thread.id > 0,
    ];
  },

  "exception"() {
    const error = new RangeError("boom");
    const thread = new Thread(() => {
      throw error;
    });
    return thrownBy(() => thread.join()) === error;
  },

  "one realm"() {
    const [global, array, thing] = new Thread(() => [globalThis, [], new Thing("x")] as const).join();
    return [global === globalThis, array instanceof Array, thing instanceof Thing];
  },

  "parallel map"() {
    const items = Array.from({ length: 5000 }, (_, id) => ({ id, name: `item ${id}` }));
    const results = new Array<{ item: object; label: string }>(items.length);
    const next = { i: 0 };
    spawn(8, () => {
      for (;;) {
        const i = Atomics.add(next, "i", 1);
        if (i >= items.length) return;
        results[i] = { item: items[i], label: items[i].name.toUpperCase() };
      }
    }).forEach(thread => thread.join());
    return [next.i, items.filter((item, i) => results[i].item === item && results[i].label === `ITEM ${i}`).length];
  },

  "shared cache"() {
    const cache = new Map<string, object>();
    const lock = new Lock();
    let misses = 0;
    const memoized = (key: string) =>
      lock.hold(() => {
        if (!cache.has(key)) cache.set(key, { miss: misses++ });
        return cache.get(key);
      });
    const seen = spawn(4, () => Array.from({ length: 200 }, (_, i) => memoized(`key ${i}`))).flatMap(t => t.join());
    return [misses, cache.size, new Set(seen).size];
  },

  // The loops have no call and no atomic in them, and end only if they see another thread's plain store.
  "cancellation"() {
    const control = { stop: false, started: 0 };
    const threads = spawn(2, () => {
      Atomics.add(control, "started", 1);
      while (!control.stop) {}
      return "stopped";
    });
    while (control.started < 2) {}
    control.stop = true;
    return threads.map(thread => thread.join());
  },

  async "live progress"() {
    const progress = { done: 0, total: 3, rendered: 0 };
    const thread = new Thread(() => {
      for (let i = 0; i < progress.total; i++) {
        Atomics.add(progress, "done", 1);
        while (Atomics.load(progress, "rendered") === i) Atomics.wait(progress, "rendered", i);
      }
    });
    const frames: string[] = [];
    const ticker = setInterval(() => {
      if (progress.done === progress.rendered) return;
      frames.push(`${progress.done}/${progress.total}`);
      Atomics.add(progress, "rendered", 1);
      Atomics.notify(progress, "rendered");
    }, 1);
    await thread.asyncJoin();
    clearInterval(ticker);
    return frames;
  },

  "blocking handoff"() {
    const lock = new Lock();
    const condition = new Condition();
    const mailbox = { ready: false, payload: null as Thing | null };
    const consumer = new Thread(() => {
      const received = lock.hold(() => {
        while (!mailbox.ready) condition.wait(lock);
        return mailbox.payload!;
      });
      return received.process();
    });
    lock.hold(() => {
      mailbox.payload = new Thing("mail");
      mailbox.ready = true;
      condition.notify();
    });
    return consumer.join();
  },

  async "async handoff"() {
    const lock = new Lock();
    const condition = new Condition();
    let message = "";
    const release = await lock.asyncHold();
    const producer = new Thread(() =>
      lock.hold(() => {
        message = "hello";
        condition.notifyAll();
      }),
    );
    while (!message) await condition.asyncWait(lock);
    release();
    await producer.asyncJoin();
    return [await lock.asyncHold(() => message), Thread.current.id];
  },

  "thread local"() {
    const local = new ThreadLocal<number>();
    local.value = 42;
    const inThread = new Thread(() => [local.value === undefined, (local.value = 43)]).join();
    return [inThread, local.value];
  },

  "restrict"() {
    const object = Thread.restrict({ f: "hello" });
    return [new Thread(() => thrownBy(() => object.f) instanceof ConcurrentAccessError).join(), object.f];
  },

  "event loop"() {
    const order: string[] = [];
    new Thread(() => {
      const self = Thread.current;
      const log = (name: string) => () => order.push(Thread.current === self ? name : "another thread");
      setTimeout(log("timeout"), 1);
      queueMicrotask(log("microtask"));
      process.nextTick(log("tick"));
    }).join();
    return order;
  },

  async "reactions run on the settling thread"() {
    const storage = new AsyncLocalStorage<string>();
    const { promise, resolve } = Promise.withResolvers<void>();
    const continued = storage.run("registered", async () => {
      await promise;
      return { thread: Thread.current, store: storage.getStore() };
    });
    const settler = new Thread(() => storage.run("settling", resolve));
    settler.join();
    const { thread, store } = await continued;
    return [thread === settler, store];
  },

  async "fetch from a thread"() {
    using server = Bun.serve({ port: 0, fetch: async request => new Response(`echo ${await request.text()}`) });
    const url = server.url.href;
    const threads = spawn(3, async i => (await fetch(url, { method: "POST", body: String(i) })).text());
    return await Promise.all(threads.map(thread => thread.asyncJoin()));
  },
};

console.log(JSON.stringify(await examples[process.argv[2]]()));
