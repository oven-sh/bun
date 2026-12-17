// bun compiled-errors-fixture.js <case> [scale]
import { AsyncLocalStorage } from "node:async_hooks";

const scale = Number(process.argv[3] ?? 1);

function same(actual, expected, what) {
  if (actual !== expected) throw new Error(`${what}: ${actual} instead of ${expected}`);
}

// Two threads call `other` over and over for as long as a third runs `main`.
async function race(main, other) {
  const state = { started: 0, isDone: false };
  const others = [0, 1].map(id =>
    new Thread(async () => {
      Atomics.add(state, "started", 1);
      Atomics.notify(state, "started");
      for (let i = 0; !Atomics.load(state, "isDone"); i++) await other(i, id);
    }).asyncJoin(),
  );
  const first = new Thread(async () => {
    for (let seen; (seen = Atomics.load(state, "started")) < 2;) Atomics.wait(state, "started", seen);
    try {
      await main();
    } finally {
      Atomics.store(state, "isDone", true);
    }
  }).asyncJoin();
  await Promise.all([first, ...others]);
}

const namesIn = stack => stack.match(/(?<=at (async )?)frame\w+/g)?.join(" ");

async function frameMaker() {
  await null;
  return new Error("made");
}
async function frameInner() {
  return [await frameMaker()][0];
}
async function frameOuter() {
  return (await Promise.all([frameInner()]))[0];
}

class Coded extends Error {
  code = "code";
  first = 0;
  second = 0;
}

const cases = {
  async "threads list the async callers of another thread's errors"() {
    const box = { error: await frameOuter() };
    await race(
      async () => {
        for (let i = 0; i < 5000 * scale; i++) Atomics.store(box, "error", await frameOuter());
      },
      () => same(namesIn(Atomics.load(box, "error").stack), "frameMaker frameInner frameOuter", "frames"),
    );
  },

  async "errors are made in a function while other threads begin to await it"() {
    const box = { promise: null };
    async function frameBusy() {
      await null;
      let error;
      for (let i = 0; i < 20; i++) error = new Error("made");
      return error;
    }
    async function frameWaiter(promise) {
      await promise;
    }
    await race(
      async () => {
        for (let i = 0; i < 1000 * scale; i++) {
          const promise = frameBusy();
          Atomics.store(box, "promise", promise);
          await null;
          same(namesIn((await promise).stack).replace(" frameWaiter", ""), "frameBusy", "frames");
        }
      },
      () => {
        const promise = Atomics.exchange(box, "promise", null);
        if (!promise) return;
        frameWaiter(promise);
        promise.then(() => {});
      },
    );
  },

  async "errors are made in a function whose caller goes on on another thread"() {
    const box = { resolve: null };
    async function frameBusy(gate, resolve, report) {
      await gate;
      Atomics.store(box, "resolve", resolve);
      const errors = [];
      for (let i = 0; i < 10; i++) errors.push(new Error("made"));
      report(errors);
    }
    async function frameWaiter(gate, report) {
      const { promise, resolve } = Promise.withResolvers();
      await Promise.race([frameBusy(gate, resolve, report), promise]);
      await null;
    }
    await race(
      async () => {
        for (let i = 0; i < 1000 * scale; i++) {
          const [gate, errors] = [Promise.withResolvers(), Promise.withResolvers()];
          // Once their Thread has ended, each function goes on on the thread that settles what it awaits.
          if (i % 2) new Thread(() => void frameWaiter(gate.promise, errors.resolve)).join();
          else frameWaiter(gate.promise, errors.resolve);
          gate.resolve();
          for (const { stack } of await errors.promise)
            same(namesIn(stack).replace(" frameWaiter", ""), "frameBusy", "frames");
        }
      },
      () => Atomics.exchange(box, "resolve", null)?.(),
    );
  },

  async "captureStackTrace() replaces frames that other threads are reading"() {
    const box = { error: null };
    box.capture = function capture(error) {
      Error.captureStackTrace(error, capture);
    };
    function frameCaptures(error, i) {
      // Only a race with the last one shows.
      for (let k = 0; k < 2 + (i % 5); k++) {
        // The frames are not kept as addresses if this call is inlined.
        Atomics.load(box, "capture")(error);
        if (!k) Atomics.store(box, "error", error);
      }
    }
    await race(
      async () => {
        for (let i = 0; i < 2000 * scale; i++) {
          await null;
          const error = new Error("made");
          frameCaptures(error, i);
          same(namesIn(error.stack), "frameCaptures", "frames");
        }
      },
      () => {
        const error = Atomics.exchange(box, "error", null);
        if (error) same(namesIn(error.stack), "frameCaptures", "frames of a reader");
      },
    );
  },

  async "the properties of an error outgrow its cell"() {
    const box = { error: new Coded("made") };
    await race(
      () => {
        for (let i = 0; i < 3000 * scale; i++) {
          const error = new Coded("made");
          Atomics.store(box, "error", error);
          for (let k = 0; k < 20; k++) {
            error.first++;
            error.second++;
          }
          same(`${error.message} ${error.first} ${error.second}`, "made 20 20", "fields");
        }
      },
      (i, id) => {
        const error = Atomics.load(box, "error");
        const key = `key${id}${i & 3}`;
        if (i & 4) delete error.code;
        error[key] = [key];
        same(error.code ?? "code", "code", "code");
        same(error[key][0], key, "added");
        if (!(i & 15)) same(typeof error.stack, "string", "stack");
      },
    );
  },

  async "the then of an awaited object comes and goes"() {
    const then = resolve => resolve("then");
    const other = resolve => resolve("other");
    const holder = Object.create(Object.create(null));
    const awaited = [holder, Object.create(holder)];
    await race(
      async () => {
        for (let i = 0; i < 50000 * scale; i++) {
          const value = await awaited[i & 1];
          if (value !== awaited[i & 1]) same(value, "then", "value");
        }
      },
      () => {
        for (let i = 0; i < 20; i++) {
          Reflect.set(holder, "then", then);
          delete holder.then;
          Reflect.set(holder, "other", other);
          delete holder.other;
        }
      },
    );
  },

  async "jobs that throw keep the stores of each thread apart"() {
    const storage = new AsyncLocalStorage();
    const step = async store => {
      const { promise, resolve } = Promise.withResolvers();
      storage.run(store, () =>
        queueMicrotask(() => {
          const thrown = Promise.resolve().then(() => {
            throw storage.getStore();
          });
          thrown.catch(value => resolve(value === storage.getStore() && value));
        }),
      );
      same(await promise, store, "in the jobs");
      same(storage.getStore(), undefined, "outside");
    };
    await race(
      async () => {
        for (let i = 0; i < 2000 * scale; i++) await step({});
      },
      () => step({}),
    );
  },
};

await cases[process.argv[2]]();
console.log("ok");
