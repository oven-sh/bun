// bun compiled-async-fixture.js <case> [scale]
import { AsyncLocalStorage } from "node:async_hooks";

const scale = Number(process.argv[3] ?? 1);

function same(actual, expected, what) {
  if (actual !== expected) throw new Error(`${what}: ${actual} instead of ${expected}`);
}

function inThreads(count, fn) {
  return Promise.all(Array.from({ length: count }, (_, i) => new Thread(fn, i).asyncJoin()));
}

// Threads that settle promises as fast as they are asked to, so that they race with the registration of reactions.
class Settlers {
  slots = [{ job: null }, { job: null }];
  turn = 0;
  isDone = false;
  threads = this.slots.map(slot => new Thread(() => this.serve(slot)));

  async serve(slot) {
    for (let idle = 0; !Atomics.load(this, "isDone");) {
      let job = Atomics.exchange(slot, "job", null);
      idle = job ? 0 : idle + 1;
      for (; job; job = job.next) job.settle(job.value);
      if (idle > 200) Atomics.wait(slot, "job", null, 1);
      await null;
    }
  }

  later(value, rejects = false) {
    const { promise, resolve, reject } = Promise.withResolvers();
    const slot = this.slots[Atomics.add(this, "turn", 1) & 1];
    const job = { settle: rejects ? reject : resolve, value, next: null };
    do job.next = Atomics.load(slot, "job");
    while (Atomics.compareExchange(slot, "job", job.next, job) !== job.next);
    Atomics.notify(slot, "job");
    return promise;
  }

  static async run(fn) {
    const settlers = new Settlers();
    try {
      await inThreads(2, id => fn(settlers, id));
    } finally {
      Atomics.store(settlers, "isDone", true);
      for (const thread of settlers.threads) await thread.asyncJoin();
    }
    // No Thread stays for `fn` now, so it moves from one settler to the next.
    await Promise.all((await inThreads(2, id => [fn(new PassingSettlers(), id)])).flat());
  }
}

// A new Thread for each promise. Some wait for the end of the calling one, and the others race with it.
class PassingSettlers {
  turn = 0;

  later(value, rejects = false) {
    const { promise, resolve, reject } = Promise.withResolvers();
    const caller = Atomics.add(this, "turn", 1) % 5 < 2 ? Thread.current : null;
    new Thread(() => (caller?.join(), (rejects ? reject : resolve)(value)));
    return promise;
  }
}

const cases = {
  async "an async function whose thread has ended goes on on the settling thread"() {
    const gates = [Promise.withResolvers(), Promise.withResolvers(), Promise.withResolvers()];
    const seen = [];
    async function wander(object) {
      let text = "";
      let i = 0;
      for (const key in object) {
        const before = /(\d+)/.exec(`k${i}`)[1];
        const value = await gates[i++].promise;
        seen.push(Thread.current);
        text +=
          key + before + value + Object.keys(object).length + JSON.stringify({ i }) + /(\w)$/.test(key) + RegExp.$1;
      }
      return text;
    }
    const [result] = new Thread(() => [wander({ a: 1, b: 2, c: 3 })]).join();
    gates.forEach((gate, i) => {
      const thread = new Thread(() => gate.resolve(i * 0.5));
      thread.join();
      same(seen[i], thread, "thread of the continuation");
    });
    same(await result, 'a003{"i":1}trueab10.53{"i":2}truebc213{"i":3}truec', "result");
  },

  async "reactions race with settling"() {
    for (let round = 0; round < 20 * scale; round++) {
      const deferreds = Array.from({ length: 200 }, () => Promise.withResolvers());
      const tally = { count: 0, sum: 0, ready: 0 };
      const note = value => {
        Atomics.add(tally, "count", 1);
        Atomics.add(tally, "sum", value.n);
      };
      const viaAwait = async promise => note(await promise);
      const viaReturn = async promise => promise;
      await inThreads(4, id => {
        Atomics.add(tally, "ready", 1);
        while (Atomics.load(tally, "ready") < 4);
        deferreds.forEach(({ promise, resolve }, n) => {
          if (id < 2) return resolve({ n });
          switch ((n + id) % 5) {
            case 0:
              return promise.then(note);
            case 1:
              return viaAwait(promise);
            case 2:
              return viaReturn(promise).then(note);
            case 3:
              return promise.catch(() => null).then(note);
            default:
              return promise
                .then(value => value.n)
                .then(n => ({ n }))
                .then(value => note(value));
          }
        });
      });
      same(tally.count, 400, "reactions");
      same(tally.sum, 199 * 200, "sum");
    }
  },

  async "reactions under a store race with settling"() {
    const storage = new AsyncLocalStorage();
    for (let round = 0, end = performance.now() + 300 * scale; round < 2 || performance.now() < end; round++) {
      const gates = Array.from({ length: 200 }, () => Promise.withResolvers());
      // A derived promise is fulfilled by the job of a reaction, and not by a resolving function.
      const promises = gates.map(({ promise }) => (round & 1 ? promise.then(value => value) : promise));
      const tally = { count: 0, arrived: 0 };
      await inThreads(3, id =>
        storage.run(id, async () => {
          const note = value => void (storage.getStore() === id && Atomics.add(tally, "count", value));
          for (let n = 0; n < 200; n++) {
            if (n % 10 === 0) {
              Atomics.add(tally, "arrived", 1);
              while (Atomics.load(tally, "arrived") < 3 * (n / 10 + 1));
            }
            if (!id) await gates[n].resolve(1);
            else if (n & 1) promises[n].then(note);
            else promises[n].catch(note).then(note);
          }
        }),
      );
      same(tally.count, 400, "reactions");
      same((await Promise.all(promises)).length, 200, "promises");
    }
  },

  "a callee ends before its caller awaits it": () =>
    Settlers.run(async settlers => {
      const leaf = async i => (await settlers.later(i)) + 1;
      const forward = async i => {
        await settlers.later(0);
        return leaf(i);
      };
      const middle = async i => (await leaf(i)) + (await forward(i));
      for (let i = 0; i < 300 * scale; i++) same(await middle(i), 2 * i + 2, "result");
    }),

  "a callee throws on another thread"() {
    // A rejection can come before its handler.
    process.on("unhandledRejection", () => {});
    process.on("rejectionHandled", () => {});
    return Settlers.run(async settlers => {
      const thrower = async i => {
        await settlers.later(i, i % 2 === 0);
        throw new Error(String(i));
      };
      const middle = async i => 1 + (await thrower(i));
      for (let i = 0; i < 200 * scale; i++) {
        let caught;
        try {
          await middle(i);
        } catch (error) {
          caught = i % 2 ? error.stack && Number(error.message) : error;
        }
        same(caught, i, "reason");
      }
    });
  },

  "the elements of a combinator settle on several threads": () =>
    Settlers.run(async settlers => {
      const boxed = async i => ({ i: await settlers.later(i) });
      for (let i = 0; i < 100 * scale; i++) {
        const [a, b, c] = await Promise.all([boxed(i), boxed(i + 1), boxed(i + 2)]);
        same(a.i + b.i + c.i, 3 * i + 3, "direct calls");
        const many = () => Array.from({ length: 12 }, (_, j) => settlers.later("v" + j));
        same((await Promise.all(many())).join(""), "v0v1v2v3v4v5v6v7v8v9v10v11", "all");
        same((await Promise.allSettled(many())).filter((each, j) => each.value === "v" + j).length, 12, "allSettled");
        same((await Promise.race(many()))[0], "v", "race");
      }
    }),

  "an async generator moves between threads": () =>
    Settlers.run(async settlers => {
      async function* numbers(count) {
        for (let i = 0; i < count; i++)
          yield i % 3 === 0 ? i : i % 3 === 1 ? settlers.later(i) : await settlers.later(i);
      }
      async function* doubled(count) {
        for await (const i of numbers(count)) yield 2 * i;
      }
      async function* both(count) {
        yield* doubled(count);
        yield* [settlers.later(2 * count)];
      }
      let expected = 0;
      for await (const value of both(300 * scale)) {
        same(value, expected, "value");
        expected += 2;
      }
      same(expected, 600 * scale + 2, "end");
      const byHand = numbers(100);
      for (let i = 0; i < 100; i++) same((await byHand.next()).value, i, "next()");
    }),

  async "threads take turns at one async generator"() {
    const count = 2000 * scale;
    async function* numbers() {
      for (let i = 0; i < count; i++) yield i % 2 ? i : await i;
    }
    const consume = async (source, id) => {
      let sum = 0;
      if (id % 2) for await (const i of source) sum += i;
      else for (let step; !(step = await source.next()).done;) sum += step.value;
      return sum;
    };
    for (const stays of [true, false]) {
      const source = numbers();
      const sums = await inThreads(4, id => (stays ? consume(source, id) : [consume(source, id)]));
      const [a, b, c, d] = await Promise.all(sums.flat());
      same(a + b + c + d, (count * (count - 1)) / 2, "sum");
    }
  },

  async "threads take turns at one generator"() {
    const count = 3000 * scale;
    function* plain() {
      for (let i = 0; i < count; i++) yield i;
    }
    function* guarded() {
      try {
        for (let i = 0; i < count; i++) yield Number(JSON.stringify([i]).slice(1, -1));
      } finally {
        yield 0;
      }
    }
    function* delegating() {
      yield* plain();
    }
    for (const source of [plain(), guarded(), delegating(), plain().map(i => i)]) {
      const [a, b, c, d] = await inThreads(4, id => {
        for (let sum = 0; ;) {
          try {
            if (id % 2) for (const i of source) sum += i;
            else for (let step; !(step = source.next()).done;) sum += step.value;
            return sum;
          } catch (error) {
            same(error.message, "Generator is executing", "error");
          }
        }
      });
      same(a + b + c + d, (count * (count - 1)) / 2, "sum");
    }
  },

  async "a generator loses its prototype while it is stepped"() {
    function* endless() {
      for (;;) yield 1;
    }
    const source = endless();
    const prototype = Object.getPrototypeOf(source);
    await inThreads(2, id => {
      for (let i = 0; i < 2000 * scale; i++) {
        if (id) Object.setPrototypeOf(source, i % 2 ? prototype : null);
        else {
          try {
            source.next();
          } catch (error) {
            same(error.constructor, TypeError, "error");
          }
        }
      }
    });
  },

  "a store follows its continuation"() {
    const lock = new Lock();
    let storage;
    return Settlers.run(async (settlers, id) => {
      // The first one is made while other threads are running jobs.
      for (let i = 0; i < 20; i++) await settlers.later(i);
      lock.hold(() => (storage ??= new AsyncLocalStorage()));
      const inner = async () => (await settlers.later(0), storage.getStore());
      for (let i = 0; i < 100 * scale; i++) {
        const store = { id, i };
        await storage.run(store, async () => {
          same(await inner(), store, "in a callee");
          same(storage.getStore(), store, "after a call");
          same(await settlers.later(0).then(() => storage.getStore()), store, "in a handler");
        });
        same(storage.getStore(), undefined, "outside");
      }
    });
  },

  async "results arrive in the order in which they were settled"() {
    const consume = async () => {
      for (let round = 0; round < 60 * scale; round++) {
        const settled = Array.from({ length: 50 }, () => Promise.withResolvers());
        const last = Promise.withResolvers();
        const seen = [];
        settled.forEach(({ promise }, i) => {
          if (i % 3 === 0) promise.then(value => seen.push(value));
          else if (i % 3 === 1) promise.catch(value => seen.push(value));
          else (async () => seen.push(await promise))();
        });
        const thread = new Thread(() => {
          settled.forEach(({ resolve, reject }, i) => (i % 3 === 1 ? reject : resolve)(i));
          last.resolve();
        });
        // The last one is settled before, while or after this thread begins to wait for it.
        if (round % 3 === 0) thread.join();
        for (const end = performance.now() + (round % 10) / 50; performance.now() < end;);
        await last.promise;
        same(seen.join(), Array.from(settled, (_, i) => i).join(), `round ${round}`);
        await thread.asyncJoin();
      }
    };
    await consume();
    await inThreads(3, consume);
  },

  async "a promise that is made fulfilled does not overtake earlier results"() {
    const named = async () => 1;
    const makers = {
      async: () => (async () => 1)(),
      named: () => named(),
      resolve: () => Promise.resolve(1),
      resolveNothing: () => Promise.resolve(),
      exists: () => Bun.file(import.meta.path).exists(),
      fetch: () => fetch("data:,x"),
    };
    for (const [name, make] of Object.entries(makers)) {
      for (let round = 0; round < 10 * scale; round++) {
        const first = Promise.withResolvers();
        const seen = [];
        const isDone = first.promise.then(() => seen.push("first"));
        const [made] = new Thread(() => {
          first.resolve();
          return [make()];
        }).join();
        await made;
        seen.push(name);
        await isDone;
        same(seen.join(), `first,${name}`, `round ${round}`);
      }
    }
  },

  async "a store ends with a job in which another thread made the first one"() {
    let storage;
    setImmediate(async () => {
      await null;
      new Thread(() => (storage = new AsyncLocalStorage()).run(1, () => {})).join();
      storage.enterWith(2);
    });
    same(await new Promise(resolve => setImmediate(() => resolve(storage.getStore()))), undefined, "next callback");
  },
};

await cases[process.argv[2]]();
console.log("ok");
