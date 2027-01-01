/// <reference path="../../../../packages/bun-types/threads.d.ts" />
import { runInNewContext } from "node:vm";

function inParallel<T>(fn: (index: number) => T, count = 4) {
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const run = (index: number) => {
    Atomics.add(gate, 0, 1);
    Atomics.notify(gate, 0);
    for (let seen; (seen = Atomics.load(gate, 0)) < count;) Atomics.wait(gate, 0, seen);
    return fn(index);
  };
  return Array.from({ length: count }, (_, index) => new Thread(run, index)).map(thread => thread.join());
}

function thrownBy(fn: () => unknown) {
  try {
    fn();
  } catch (error) {
    return error as Error;
  }
  throw new Error("nothing was thrown");
}

const tag = (strings: TemplateStringsArray) => strings;
const distinct = <T>(values: T[]) => [...new Set(values)];

/** Collects while a thread runs `spin`, which neither allocates nor blocks, and returns once flag[1] is set. */
function collectDuring(spin: (flag: Int32Array) => unknown) {
  const flag = new Int32Array(new SharedArrayBuffer(8));
  const thread = new Thread(() => {
    const held = Array.from({ length: 100 }, (_, i) => ({ i }));
    Atomics.store(flag, 0, 1);
    Atomics.notify(flag, 0);
    spin(flag);
    return held.reduce((sum, each) => sum + each.i, 0);
  });
  Atomics.wait(flag, 0, 0);
  for (let i = 0; i < 3; i++) Bun.gc(true);
  new ArrayBuffer(8).transfer();
  Atomics.store(flag, 1, 1);
  return thread.join();
}

let counter = 0;
let view = new Int32Array(4).fill(7);
let latest: { round: number; text: string } | undefined;

class Shape {
  area() {
    return 0;
  }
}
class Square extends Shape {
  #side: number;
  constructor(side: number) {
    super();
    this.#side = side;
  }
  override area() {
    return this.#side ** 2;
  }
}

function inner(): never {
  throw new RangeError("from a thread");
}
function outer() {
  inner();
  return 1;
}
function recurse(depth: number): number {
  return recurse(depth + 1) + 1;
}
function ping(flag: Int32Array): number {
  return Atomics.load(flag, 1) ? 0 : pong(flag);
}
function pong(flag: Int32Array): number {
  return ping(flag);
}
const byValue: ((flag: Int32Array, turn: number) => number)[] = [];
for (let i = 0; i < 3; i++) byValue.push((flag, turn) => (Atomics.load(flag, 1) ? i : byValue[turn](flag, i)));
byValue.push(Function.prototype as any);
function tree(flag: Int32Array, depth: number): number {
  return !depth || Atomics.load(flag, 1) ? 1 : tree(flag, depth - 1) + tree(flag, depth - 1);
}

const cases: Record<string, () => unknown> = {
  "threads run at the same time"() {
    const turn = new Int32Array(new SharedArrayBuffer(4));
    inParallel(index => {
      for (let next = index; next < 20; next += 2) {
        while (Atomics.load(turn, 0) !== next);
        Atomics.store(turn, 0, next + 1);
      }
    }, 2);
    return turn[0];
  },

  "module variables are shared"() {
    const lock = new Lock();
    inParallel(() => {
      for (let i = 0; i < 1000; i++) lock.hold(() => counter++);
    });
    return counter;
  },

  "a module variable keeps what a thread stored in it alive"() {
    const seen: string[] = [];
    for (let round = 0; round < 3; round++) {
      Bun.gc(true);
      new Thread(() => void (latest = { round, text: `round ${round}` })).join();
      inParallel(() => {
        let garbage;
        for (let i = 0; i < 2000; i++) garbage = Array.from({ length: 50 }, () => ({ round: -1, text: `${i}` }));
        return garbage;
      });
      seen.push(latest!.text);
    }
    return seen;
  },

  "a module variable holds views of different lengths"() {
    const views = [view, new Int32Array(1 << 20).fill(7)];
    return distinct(
      inParallel(index => {
        for (let i = 0; i < 200_000; i++) {
          if (index < 2) view = views[i & 1];
          else if ((view[(1 << 20) - 1] ?? 7) !== 7) return false;
        }
        return true;
      }),
    );
  },

  "threads reach a site for the first time together"() {
    const made = inParallel(index => ({ square: new Square(index), fn: inner, strings: tag`constant` }));
    return [
      made.map(each => each.square.area()),
      made.every(each => each.square instanceof Shape),
      distinct(made.map(each => Object.getPrototypeOf(each.square))).length,
      distinct(made.map(each => each.fn)).length,
      distinct(made.map(each => each.strings)).length,
    ];
  },

  "each thread caches properties by itself"() {
    const objects: any[] = Array.from({ length: 64 }, (_, i) =>
      JSON.parse(`{"k${i}":0,${i % 2 ? '"b":0,' : ""}"a":${i}}`),
    );
    return distinct(
      inParallel(index => {
        let sum = 0;
        for (let i = 0; i < 6400; i++) sum += objects[(i * (2 * index + 1)) % 64].a;
        return sum;
      }),
    );
  },

  "an error has the stack of its thread"() {
    const errors = inParallel(() => thrownBy(outer));
    return distinct(
      errors.map(error =>
        error
          .stack!.match(/(?<=at )\w+(?= )/g)!
          .slice(0, 3)
          .join(),
      ),
    );
  },

  "exceptions pass through native frames"() {
    return inParallel(index => {
      let caught = 0;
      for (let i = 0; i < 200; i++) {
        try {
          JSON.parse("[1]", () => {
            throw index;
          });
        } catch (thrown) {
          if (thrown === index) caught++;
        }
      }
      return caught;
    });
  },

  "a read of null throws"() {
    const squares = [new Square(1), null] as Square[];
    return distinct(inParallel(() => thrownBy(() => squares.map(square => square.area())).name));
  },

  "stack overflow"() {
    return distinct(inParallel(() => thrownBy(() => recurse(0)).name));
  },

  "a loop stops for other threads": () =>
    collectDuring(flag => {
      while (!Atomics.load(flag, 1));
    }),
  "recursion stops for other threads": () => collectDuring(flag => tree(flag, 60)),
  "tail calls stop for other threads": () => collectDuring(ping),
  "tail calls of values stop for other threads": () => collectDuring(flag => byValue[0](flag, 1)),

  "Math.random"() {
    const numbers = inParallel(() => {
      const own = new Float64Array(20000);
      for (let i = 0; i < own.length; i++) own[i] = Math.random();
      return [...own];
    });
    // Two of them are equal by chance once in three million runs.
    return distinct(numbers.flat()).length >= 79999;
  },

  "interpreted code calls compiled code"() {
    return inParallel(index => [
      runInNewContext("make(index).area()", { make: (side: number) => new Square(side), index }),
      runInNewContext("try { fail() } catch (error) { error.name }", { fail: outer }),
    ]).join(" ");
  },

  "threads share an array iterator of a context"() {
    const iterator: IterableIterator<number> = runInNewContext("new Array(200000).keys()");
    const counts = inParallel(() => {
      let count = 0;
      while (!iterator.next().done) count++;
      return count;
    });
    return counts.reduce((a, b) => a + b);
  },

  "a thread starts threads"() {
    return inParallel(i => inParallel(j => new Square(i + j).area(), 2), 2).join(" ");
  },

  async "a Worker and its threads have their own variables"() {
    const counts = [0, 1].map(async () => {
      const worker = new Worker(import.meta.url);
      const closed = new Promise(resolve => worker.addEventListener("close", resolve));
      const count = await new Promise((resolve, reject) => {
        worker.onmessage = event => resolve(event.data);
        worker.onerror = reject;
      });
      worker.terminate();
      await closed;
      return count;
    });
    return [...(await Promise.all(counts)), counter];
  },

  "exit while threads run"() {
    const running = new Int32Array(new SharedArrayBuffer(4));
    new Thread(() => {
      for (;;) Atomics.store(running, 0, 1);
    });
    while (!Atomics.load(running, 0));
    console.log("true");
    process.exit(0);
  },
};

if (Bun.isMainThread) console.log(JSON.stringify(await cases[process.argv[2]]()));
else {
  new Thread(ping, new Int32Array(2));
  postMessage(cases["module variables are shared"]());
}
