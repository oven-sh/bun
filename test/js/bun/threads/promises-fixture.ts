/// <reference path="../../../../packages/bun-types/threads.d.ts" />
// Runs the scenario that is named by its argument, and prints the result.
import { AsyncLocalStorage } from "node:async_hooks";
import { readFile } from "node:fs/promises";

const range = (length: number) => Array.from({ length }, (_, index) => index);
const turn = () => new Promise(resolve => setImmediate(resolve));
const where = (thread: Thread<unknown>) => (Thread.current === thread ? "here" : "elsewhere");
const once = (event: string) => new Promise<void>(resolve => process.once(event, () => resolve()));

// Other threads finish their turns before each handler is added.
function handleInSameTurn() {
  const seen: string[] = [];
  const direct = Promise.withResolvers();
  new Thread(direct.reject, "direct").join();
  direct.promise.catch(reason => seen.push(reason));

  const source = Promise.withResolvers<void>();
  const derived = source.promise.then(() => Promise.reject("derived"));
  const call = (async () => {
    await source.promise;
    throw "call";
  })();
  new Thread(source.resolve).join();
  derived.catch(reason => seen.push(reason));
  call.catch(reason => seen.push(reason));
  return turn().then(() => seen);
}

async function handleLate() {
  const maker = Thread.current;
  const events: string[] = [];
  process.on("unhandledRejection", reason => events.push(`unhandledRejection ${reason} ${where(maker)}`));
  process.on("rejectionHandled", () => events.push(`rejectionHandled ${where(maker)}`));
  const { promise, reject } = Promise.withResolvers();
  const [reported, handled] = [once("unhandledRejection"), once("rejectionHandled")];
  new Thread(reject, "late").join();
  await reported;
  new Thread(() => void promise.catch(() => {})).join();
  await handled;
  return events;
}

const scenarios: Record<string, () => unknown> = {
  "handled in the same turn": handleInSameTurn,
  "handled in the same turn of a thread": () => new Thread(handleInSameTurn).asyncJoin(),
  "handled late": handleLate,
  "handled late on a thread": () => new Thread(handleLate).asyncJoin(),

  "made by the main thread"() {
    new Thread(Promise.withResolvers().reject, new Error("nobody handles this"));
  },
  "made by a thread that has ended"() {
    new Thread(() => Promise.withResolvers()).join().reject(new Error("nobody handles this"));
  },

  async "handlers race with reports"() {
    const states = new Map<Promise<unknown>, string>();
    const progress = { reports: 0 };
    process.on("unhandledRejection", (_, promise) => {
      states.set(promise, states.get(promise) + "unhandled ");
      progress.reports++;
    });
    process.on("rejectionHandled", promise => states.set(promise, states.get(promise) + "handled"));
    const promises = range(2000).map(() => Promise.reject());
    for (const promise of promises) states.set(promise, "");
    const done = { done: false };
    const thread = new Thread(() => {
      // Always the one that is about to be reported.
      for (let i = 0, reports = 0; !done.done && i < promises.length;) {
        if (progress.reports === reports) continue;
        reports = progress.reports;
        while (i < promises.length && states.get(promises[i])) i++;
        promises[i++]?.catch(() => {});
      }
      for (const promise of promises) promise.catch(() => {});
    });
    await turn();
    done.done = true;
    await thread.asyncJoin();
    await turn();
    return [...states.values()].filter(state => state !== "" && state !== "unhandled handled");
  },

  async "a pool that settles its callers' promises"() {
    const storage = new AsyncLocalStorage<number>();
    const [lock, condition] = [new Lock(), new Condition()];
    const queue: ((() => void) | null)[] = [];
    const push = (job: (typeof queue)[number]) => lock.hold(() => (queue.push(job), condition.notify()));
    const submit = (fn: () => number) => new Promise<number>(resolve => push(() => resolve(Promise.try(fn))));
    const workers = range(3).map(
      () =>
        new Thread(async () => {
          for (;;) {
            const job = lock.hold(() => {
              while (!queue.length) condition.wait(lock);
              return queue.shift();
            });
            if (!job) return;
            job();
            await turn();
          }
        }),
    );
    const counts = { fulfilled: 0, rejected: 0, wrongStore: 0 };
    const client = async (id: number) => {
      for (const i of range(50)) {
        try {
          await submit(() => {
            if (i % 2) throw new RangeError();
            return i;
          });
          Atomics.add(counts, "fulfilled", 1);
        } catch {
          Atomics.add(counts, "rejected", 1);
        }
        if (storage.getStore() !== id) Atomics.add(counts, "wrongStore", 1);
      }
    };
    Promise.all(range(8).map(id => storage.run(id, client, id))).then(() => workers.forEach(() => push(null)));
    await Promise.all(workers.map(worker => worker.asyncJoin()));
    return counts;
  },

  // The error gets the stack of whoever awaits the promise.
  async "an I/O error while other threads add reactions"() {
    const shared = { promise: null as Promise<unknown> | null, done: false, added: 0, ran: 0 };
    const threads = range(2).map(
      () =>
        new Thread(() => {
          for (let last: Promise<unknown> | null = null; !shared.done;) {
            if (shared.promise === last) continue;
            last = shared.promise!;
            for (let i = 0; i < 20; i++) {
              Atomics.add(shared, "added", 1);
              last.then(() => {}).catch(() => Atomics.add(shared, "ran", 1));
            }
          }
        }),
    );
    const codes = new Set();
    for (const _ of range(100)) {
      await (shared.promise = readFile(import.meta.path + ".missing")).catch(error => codes.add(error.code));
    }
    shared.done = true;
    await Promise.all(threads.map(thread => thread.asyncJoin()));
    return [...codes, shared.added - shared.ran];
  },

  async "threads that share an async generator with timers"() {
    async function* numbers() {
      for (const i of range(200)) {
        if (!(i % 10)) await turn();
        yield i;
      }
    }
    const generator = numbers();
    const values: number[] = [];
    const consume = async () => {
      for await (const value of generator) values.push(value);
    };
    await Promise.all(range(4).map(() => new Thread(() => void consume()).asyncJoin()));
    return [values.length, new Set(values).size];
  },
};

const result = await scenarios[process.argv[2]]();
if (result !== undefined) console.log(JSON.stringify(result));
