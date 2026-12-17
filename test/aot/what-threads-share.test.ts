// The sharing analysis. harness/sharing.ts says how the programs are checked.
import { expect } from "bun:test";
import {
  analyze,
  analyzeAsIs,
  apart,
  expectAsListed,
  inBothModes,
  lose,
  needlessly,
  nothingAdded,
  passed,
  type Program,
} from "./harness/sharing";
import { describe, test } from "./supported";

describe.concurrent("nothing else is shared", () => {
  const programs: Record<string, Program> = {
    "a parallel map": `
      class Result {
        constructor(item) {
          this.item = item;
          this.parts = [];
        }
        add(part) {
          this.parts.push({ part });
        }
      }
      function transform(item) {
        const result = new Result(item);
        item.tags.forEach(tag => result.add(tag));
        return result;
      }
      const items = [];
      for (let i = 0; i < 1000; i++) items.push({ i, tags: ["a", "b"] });
      const results = new Array(items.length);
      const next = { i: 0 };
      const workers = Array.from({ length: 4 }, () => new Thread(() => {
        for (;;) {
          const i = Atomics.add(next, "i", 1); // shared
          if (i >= items.length) return;
          const result = transform(items[i]);
          results[i] = result; // shared
        }
      }));
      workers.forEach(thread => thread.join());
      console.log(results.every((result, i) => // shared
        result.item.i === i && result.parts.length === 2));`,
    "sorted and filtered copies of what threads only read": `
      const view = Float64Array.of(3, NaN, 1, 2);
      const rows = [{ key: 2 }, { key: 1 }];
      function work() {
        const kept = view.filter(it => it > 1).sort((a, b) => a - b);
        return kept[0] + view.toSorted((a, b) => a - b).length + rows.toSorted((a, b) => a.key - b.key)[0].key;
      }
      const threads = [new Thread(work), new Thread(work)];
      console.log(threads.every(thread => thread.join() === 7));`,
    "the result of a step that a pattern or a Set reads": `
      const step = { value: 1, done: false };
      class Steps {
        left = 3;
        next() { return this.left-- ? step : { value: 0, done: true }; }
      }
      class Bag {
        [Symbol.iterator]() { return new Steps(); }
      }
      function count(bag) {
        const [, ...rest] = bag; // shared
        const set = new Set(bag); // shared
        return rest.length + set.size;
      }
      const thread = new Thread(() => {
        step.value = 1; // shared
      });
      console.log(count(new Bag()) === 3);
      thread.join();`,
    "a cache under a lock": `
      const cache = new Map();
      const lock = new Lock();
      function memoized(key) {
        let hit;
        lock.hold(() => {
          const found = cache.get(key); // shared
          hit = found;
        });
        if (hit) return hit;
        const value = new Map();
        value.set(key, [key]);
        lock.hold(() => { cache.set(key, value); }); // shared
        return value;
      }
      function work() {
        const seen = [];
        for (let i = 0; i < 100; i++) seen.push(memoized(i % 10).get(i % 10)[0]);
        return seen;
      }
      const threads = [new Thread(work), new Thread(work)];
      console.log(threads.every(thread => thread.join().join() === work().join()));`,
    "one field of an object": `
      const control = { stop: false, step: 2 };
      const thread = new Thread(() => {
        let sum = 0;
        while (!control.stop) // shared
          sum += control.step;
        return sum;
      });
      control.stop = true; // shared
      console.log(thread.join() % 2 === 0);`,
    "an element of a view that a loop waits for": `
      const flags = new Int32Array(2);
      const thread = new Thread(() => {
        Atomics.store(flags, 0, 1); // either
        let turns = 0;
        while (!flags[1]) turns++; // either
        return turns;
      });
      while (!Atomics.load(flags, 0)); // either
      flags[1] = 1; // either
      console.log(thread.join() >= 0);`,
    "one variable of a scope": `
      function run() {
        let done = false;
        let limit = 1;
        let turns = 0;
        limit++;
        const count = () => turns++;
        const thread = new Thread(() => {
          while (!done); // shared
          return limit;
        });
        count();
        done = true; // shared
        return thread.join() + turns;
      }
      console.log(run() === 3);`,
    "what is built for a thread and what it hands back": `
      function chunk(n) {
        const words = [];
        for (let i = 0; i < 100; i++) words.push("w" + ((i * n) % 7) + " x");
        return { words };
      }
      function count({ words }) {
        const counts = new Map();
        for (const text of words) for (const word of text.split(/ /)) counts.set(word, (counts.get(word) ?? 0) + 1);
        return [...counts].sort((a, b) => b[1] - a[1]);
      }
      const threads = [];
      for (let n = 1; n < 4; n++) threads.push(new Thread(count, chunk(n)));
      const lists = await Promise.all(threads.map(thread => thread.asyncJoin()));
      console.log(lists.every(list => list.shift()[1] === 100));`,
    "what the main thread hands to the library": `
      import { EventEmitter } from "node:events";
      const emitter = new EventEmitter();
      const log = [];
      emitter.on("result", list => log.push(list.pop()));
      const thread = new Thread(n => {
        const list = [];
        for (let i = 0; i < n; i++) list.push({ i });
        return list;
      }, 10);
      emitter.emit("result", [0]);
      emitter.emit("result", thread.join());
      console.log(log[1].i === 9);`,
    "a class whose instances the main thread hands to the library": `
      import { EventEmitter } from "node:events";
      class Counter {
        counts = {};
        add(word) { this.last = word; this.counts[word.length] = 1; }
        *[Symbol.iterator]() { yield (strings => strings[0])\`a\`; }
      }
      process.on("uncaughtException", () => {});
      new EventEmitter().on("event", counter => counter.add("a")).emit("event", new Counter());
      console.log(new Thread(() => {
        const counter = new Counter();
        for (const word of counter) counter.add.call(counter, word);
        return counter.last;
      }).join() === "a");`,
    "what a thread fails with and the main thread hands to the library": `
      import { EventEmitter } from "node:events";
      const thread = new Thread(async () => {
        await Bun.sleep(0);
        throw new Error("", { cause: { line: 1 } });
      });
      const error = await thread.asyncJoin().catch(error => error);
      new EventEmitter().on("failed", error => console.log(error.cause.line === 1)).emit("failed", error);`,
    "tables of other modules": {
      "table.mjs": `
        export const squares = [];
        for (let i = 0; i < 10; i++) squares.push(i * i);`,
      "names.cjs": `
        const names = new Map();
        names.set(9, "nine");
        exports.nameOf = n => names.get(n);`,
      "data.json": `{ "list": [{ "at": 3 }] }`,
      "main.mjs": `
        import { squares } from "./table.mjs";
        import { nameOf } from "./names.cjs";
        import data from "./data.json";
        console.log(new Thread(() => nameOf(squares[data.list[0].at])).join() === "nine");`,
    },
    "the value of a promise that join() returns": `
      const list = await new Thread(async () => [1]).join(); // either
      list.push(2);
      console.log(list.length === 2);`,
    "a failure that only the main thread joins": `
      try {
        new Thread(() => { throw new Error(); }).join();
      } catch (error) {
        error.added = 1;
        console.log(error.added === 1);
      }`,
    "what is loaded before the first thread": `
      const index = new Map();
      async function main() {
        const rows = JSON.parse(await new Blob(['[{"id":1},{"id":2}]']).text());
        await Bun.sleep(0);
        for (const row of rows) index.set(row.id, row);
        console.log(await new Thread(() => index.get(2).id).asyncJoin() === 2);
      }
      main();`,
    "promises, timers and generators inside a thread": `
      function* numbers() {
        for (let i = 0; i < 3; i++) yield { i };
      }
      async function* later() {
        for (const number of numbers()) yield await new Promise(resolve => setImmediate(resolve, number));
      }
      const thread = new Thread(async () => {
        const list = [];
        for await (const number of later()) list.push(number.i++);
        await Bun.sleep(0);
        queueMicrotask(() => list.push(3));
        try {
          await Promise.reject(new RangeError("4"));
        } catch (error) {
          list.push(+error.message);
        }
        return list;
      });
      console.log((await thread.asyncJoin()).join() === "0,1,2,3,4");`,
    "ThreadLocal": `
      const scratch = new ThreadLocal();
      function work() {
        scratch.value ??= [];
        return scratch.value.push({});
      }
      const thread = new Thread(work);
      console.log(work() + thread.join() === 2);`,
    "typed arrays, dictionaries and the host": `
      const encoder = new TextEncoder();
      const sums = new Float64Array(4);
      function work(part) {
        const start = performance.now() + Date.now() + Math.random();
        const counts = {};
        for (const word of "a b a".split(" ")) counts[word] = (counts[word] ?? 0) + 1;
        const text = JSON.stringify(counts).replace(/\\d/g, digit => digit.repeat(2));
        const bytes = encoder.encode(text); // either
        part[0] = bytes.length + Buffer.from(text).toString("hex").length;
        if (start < 0) console.log("never", counts, Bun.hash(bytes));
      }
      [0, 2].map(i => new Thread(work, sums.subarray(i))).forEach(thread => thread.join());
      console.log(sums.join() === "45,0,45,0");`,
    "beside evaluated text, which cannot start a thread unseen": `
      const log = [];
      const lists = Array.from({ length: 2 }, (_, i) => new Array(2).fill(i));
      log.push(new Thread(() => lists[1][1]).join());
      try {
        new Function("f", "new " + (process.argv[2] ?? "T") + "hread(f).join()")(() => log.push("started"));
      } catch (error) {
        log.push(error.name);
      }
      console.log(log.join() === "1,TypeError");`,
    "reads that fill caches, by many threads at once": `
      class Point {
        #hidden = [1];
        static origin = { x: 0 };
        constructor(x) { this.x = x; this.y = x + 0.5; }
        get sum() { return this.x + this.y + this.#hidden[0]; }
      }
      function make(n) {
        const ints = [], doubles = [], holes = new Array(8), byName = {}, byNumber = new Map(), byText = new Map(), byObject = new Map();
        for (let i = 0; i < 3 + (n % 40); i++) {
          ints.push(i);
          doubles.push(i / 2);
          byName["k" + i] = i;
          byNumber.set(i * 3, i);
          byText.set("a rather long key, number " + i, i);
          byObject.set(new Point(i), i);
        }
        holes[3] = n;
        byNumber.delete(3);
        delete byName.k1;
        const key = new Point(n);
        return { ints, doubles, holes, byName, byNumber, byText, byObject, key, set: new Set(ints), empty: new Map(), emptySet: new Set(), weak: new WeakMap([[key, n]]),
          literal: [1, 2, 3], tree: { list: [{ a: 1 }], b: "b" }, parsed: JSON.parse('{"p":[1,{"q":2}]}'), date: new Date(n * 1e9), bytes: new Uint8Array(ints), add: x => x + n };
      }
      function scale(list) {
        let sum = 0.5;
        for (let i = 0; i < list.length; i++) sum += list[i] * 1.5;
        return sum;
      }
      function read(it) {
        let sum = scale(it.ints) + scale(it.doubles) + scale(it.literal) + it.add(1) + it.key.sum + Point.origin.x;
        for (const map of [it.byNumber, it.byText, it.byObject, it.empty]) {
          for (const key of map.keys()) sum += map.get(key);
          map.forEach(value => (sum += value));
          sum += [...map].length + new Map(map).size + map.has(0.5) + map.has("x") + map.has(it) + map.values().next().done;
        }
        for (const set of [it.set, it.emptySet]) for (const value of set.union(set)) sum += value + set.has(value) + Array.from(set).length;
        for (const list of [it.ints, it.doubles, it.holes, it.literal])
          sum += list.slice().push({}) + [...list].push(0.5) + list.concat(list).length + list.toSorted().indexOf(2) + list.join().length + list.map(x => x).length + (Math.max(...list) || 0);
        for (const object of [it.byName, it.tree, it.parsed, it.key]) {
          for (const name in object) sum += name.length + Object.hasOwn(object, name);
          sum += Object.keys({ ...object }).length + Object.entries(object).length + JSON.stringify(object).length;
        }
        return sum + it.byName["k" + 2] + it.weak.get(it.key) + it.date.getUTCMonth() + it.date.getDay() + it.bytes.subarray(1).buffer.byteLength + new WeakSet([it]).has(it);
      }
      const count = 500;
      const items = Array.from({ length: count }, (_, n) => make(n));
      const arrived = new Int32Array(count);
      const threads = [0, 1, 2].map(() => new Thread(() => items.map((item, n) => {
        Atomics.add(arrived, n, 1);
        for (let spins = 0; spins < 20000 && Atomics.load(arrived, n) < 3; spins++);
        return read(item);
      }).join()));
      const expected = Array.from({ length: count }, (_, n) => read(make(n))).join();
      console.log(threads.every(thread => thread.join() === expected) && !expected.includes("NaN"));`,
    "writes behind the store that publishes": `
      const box = { list: null };
      function publish(list) {
        box.list = list; // shared
      }
      new Thread(() => {
        const inner = [];
        const outer = { inner };
        const other = [];
        inner.push(1);
        publish(outer);
        other.push(1);
        inner.push(2); // shared
        const again = [];
        for (let i = 0; i < 2; i++) {
          const fresh = [];
          fresh.push(i);
          again.push(i); // shared
          publish([again, fresh]);
        }
      }).join();
      console.log(box.list.length === 2); // shared`,
    "a continuation of the main thread that another settles": `
      const { promise, resolve } = Promise.withResolvers();
      const log = [];
      const own = [];
      async function wait() {
        const local = [];
        await promise; // shared
        local.push(1); // either
        log.push(Thread.current.id); // shared
      }
      async function waitAtHome() {
        await null;
        own.push(1);
      }
      wait().then(() => // shared
        log.push(Thread.current.id)); // shared
      waitAtHome();
      const thread = new Thread(() =>
        resolve()); // shared
      log.push(0); // shared
      thread.join();
      console.log(log.filter(id => id === thread.id).length === 0); // shared`,
    "a continuation on the thread that settles": `
      const { promise, resolve } = Promise.withResolvers();
      const log = [];
      const own = [];
      async function wait() {
        const local = [];
        await promise; // shared
        local.push(1); // either
        log.push(Thread.current.id); // shared
      }
      async function waitAtHome() {
        await null;
        own.push(1);
      }
      new Thread(() =>
        void wait().then(() => // shared
          log.push(Thread.current.id))).join(); // shared
      waitAtHome();
      const thread = new Thread(() =>
        resolve()); // shared
      log.push(0); // shared
      thread.join();
      console.log(log.filter(id => id === thread.id).length === 2); // shared`,
  };
  test.each(Object.keys(programs))("%s", async name => {
    await expectAsListed(name, programs[name]);
  });
});

test.concurrent("a result that gets to untracked code is not shared while its thread fills it", async () => {
  const program = `
    import tracked from "node:path";
    const path = new CustomEvent("", { detail: tracked }).detail; // either
    function count(name) {
      const counts = new Map(), early = [], inner = [];
      const outer = { inner };
      for (const part of path.normalize(name).split("/")) // either
        counts.set(part, [counts.size]);
      path.format({ early, outer }); // either
      early.push(1); // shared
      inner.push(1); // shared
      return { counts, early, outer };
    }
    const threads = path.normalize("a/b c").split(" ").map(name => new Thread(count, name)); // either
    const { counts } = new Thread(count, "d").join(); // either
    path.format(counts); // either
    counts.clear(); // shared
    console.log(threads[0].join().counts.size === 2); // shared`;
  expect(await analyze(program)).toMatchObject({ missed: [], needless: [], run: passed });
});

inBothModes("native code on a thread", flags => {
  // With an object stored in a module, the library is not told apart from untracked code.
  const patchesModule = `import path from "node:path"; path.kept = {};`;
  const onThread = (expression: string, before = "") =>
    analyzeAsIs(`${before} console.log(new Thread(() => ${expression}).join());`, ...flags);
  // Without the switch, printing alone is untracked code.
  const printedOnThread = (expression: string, before = "") =>
    analyzeAsIs(`${before} new Thread(() => console.log(${expression})).join();`, nothingAdded, ...flags);

  test.each([
    `Bun.inspect({ [Symbol.for("nodejs.util.inspect.custom")]: () => "true" })`,
    `Object.prototype.hasOwnProperty.call(process, "nextTick")`,
    `Object.getOwnPropertyDescriptor(process, "nextTick").enumerable`,
    `Object.defineProperty(process, "nextTick", { enumerable: false }) === process`,
    `delete process.finalization`,
    `typeof Atomics.load(process, "nextTick") === "function"`,
    `Object.values(console).length > 0`,
    `Reflect.set({}, "Console", 1, console)`,
  ])("is known to run the library for %s", async expression => {
    // The check at run time aborts if the library is compiled for the main thread.
    expect(await onThread(expression)).toMatchObject({ run: passed });
    expect(await printedOnThread(expression)).toMatchObject({ run: passed });
  });

  test("is known to run the library to print an object that inspects itself", async () => {
    const object = `{ [Symbol.for("nodejs.util.inspect.custom")]: () => "true" }`;
    expect(await printedOnThread(object)).toMatchObject({ run: passed });
  });

  test("runs untracked code if it runs the library of a program that patches it", async () => {
    for (const way of [onThread, printedOnThread]) {
      const { untracked } = await way(`Object.values(console).length > 0`, patchesModule);
      expect(untracked).toContainEqual(expect.stringContaining("a thread may run untracked code"));
    }
  });

  test.each([`({ ...console }).log`, `Object.values(console).find(f => f === console.log)`])(
    "is followed through %s",
    async log => {
      const { run } = await analyze(
        `
        const custom = { [Symbol.for("nodejs.util.inspect.custom")]: () => "true" };
        new Thread(() => ${log}(custom)).join();`,
        ...flags,
      );
      expect(run).toEqual(passed);
    },
  );

  test.each([
    `Bun.inspect({ [Symbol("data")]: [1] }).length > 0`,
    `Bun.inspect({ toJSON: () => 1 }).length > 0`,
    `process.cwd().length > 0`,
    `Object.getOwnPropertyDescriptor({ a: console.log }, "a").enumerable`,
    `Object.keys(Math).length === 0`,
  ])("runs only the listed untracked code for %s", async expression => {
    expect(await onThread(expression, patchesModule)).toMatchObject({ ...needlessly(expression), run: passed });
    expect(await printedOnThread(expression, patchesModule)).toMatchObject({ untracked: [], run: passed });
  });
});

test.concurrent("a function whose first operation is in a handler can be checked at run time", async () => {
  const { run } = await analyze(`
    globalThis.first = function (list) {
      try {
        throw list;
      } catch ([value]) {
        return value;
      }
    };
    new Thread(() => {}).join();
    console.log(globalThis.first([true]));`);
  expect(run).toEqual(passed);
});

inBothModes("the engine itself uses", flags => {
  const returning = (promise: string) => `
    const promise = ${promise};
    const thread = new Thread(() => promise);
    promise.then(() => {}); // shared
    await promise;
    console.log(thread.join() === promise);`;
  const adopting = (adopt: string) => `
    const value = {}, promise = Promise.resolve(value);
    const thread = new Thread(() => void ${adopt});
    value.added = 1; // shared
    console.log(!thread.join());`;
  const rejecting = (entry: string, joined: string) => `${lose}
    const thread = new Thread(${entry});
    const promise = ${joined}.join();
    await promise.catch( // shared
      ({ inner }) =>
        void (inner.added = 1)); // shared
    console.log(true);`;
  const throwing = (value: string, alias = "value") => `${lose}
    const value = ${value}, alias = ${alias};
    const thread = new Thread(() => { throw value; });
    alias.added = 1; // shared
    try { thread.join(); } catch (thrown) { console.log(thrown === value); }`;
  const programs: Record<string, Program> = {
    "a promise that a thread returns": returning(`new Promise(resolve => setTimeout(resolve, 1))`),
    "a promise of the host that a thread returns": returning(`Bun.sleep(1)`),
    "an untracked promise that a thread returns":
      lose + returning(`lose(new Promise(resolve => setTimeout(resolve, 1)))`),
    "the value of a promise that an async function returns": adopting(`(async () => promise)()`),
    "the value of a promise that asyncHold() waits for": adopting(`new Lock().asyncHold(() => promise)`),
    "the value of a promise that asyncJoin() waits for": adopting(`new Thread(() => promise).asyncJoin()`),
    "the value that finally() passes on after a promise": `
      const value = {}, { promise, resolve } = Promise.withResolvers();
      Promise.resolve(value).finally(() => promise);
      await Bun.sleep(0);
      const thread = new Thread(() => resolve());
      value.added = 1; // shared
      console.log(!thread.join());`,
    "the reason of a promise that join() returns": rejecting(`() => Promise.reject({ inner: {} })`, `thread`),
    "the reason of an async function that is joined": rejecting(`async () => { throw { inner: {} }; }`, `thread`),
    "the reason of a promise that untracked code joins": rejecting(
      `() => Promise.reject({ inner: {} })`,
      `lose(thread)`,
    ),
    "an object that a thread throws": throwing(`{}`),
    "an error that a thread throws": throwing(`new Error()`),
    "an untracked object that a thread throws": throwing(`lose({})`),
    "an object that a thread throws and untracked code has": throwing(`{}`, `lose(value)`),
    "a failure that join() throws on a thread": `
      const failed = new Thread(() => { throw {}; });
      const joiner = new Thread(() => { try { failed.join(); } catch {} });
      try { failed.join(); } catch (thrown) { thrown.added = 1; } // shared
      console.log(!joiner.join());`,
  };
  test.each(Object.keys(programs))("%s", async name => {
    expect(await analyze(programs[name], ...flags)).toMatchObject({ missed: [], run: passed });
  });
});

inBothModes("an error that nothing handles is printed", flags => {
  const programs: Record<string, Program> = {
    "with its getters": `
      const log = [];
      class Failure extends Error { get message() {
        return log.push(1); // shared
      } }
      new Thread(() => void Promise.reject(new Failure())).join();`,
    "with its getters on the main thread": `
      const log = [];
      new Thread(() =>
        log.length).join(); // shared
      throw { get message() { return log.push(1); } };`,
    "with the iterator of a map": `
      const log = [];
      class Table extends Map { *[Symbol.iterator]() {
        log.push(1); // shared
      } }
      new Thread(() => void Promise.reject(new Table([[1, 2]]))).join();`,
    "with what it leads to": `
      const list = [], box = { list };
      const thread = new Thread(() => queueMicrotask(() => { throw { box }; }));
      list.push(1); // shared
      thread.join();`,
    "if it is untracked": `
      const list = [];
      const thread = new Thread(reason => void Promise.reject(reason), new CustomEvent("", { detail: { list } }).detail);
      list.push(1); // shared
      thread.join();`,
    "by the thread that made the promise": `
      const box = { reject: null, isRejected: false };
      const thread = new Thread(() => {
        box.reject = Promise.withResolvers().reject;
        while (!box.isRejected);
      });
      while (!box.reject);
      const list = [];
      box.reject({ inner: { list } });
      list.push(1); // shared
      box.isRejected = true;
      thread.join();`,
    "beside the main thread, if a joined thread made the promise": `
      const { reject } = new Thread(() => Promise.withResolvers()).join();
      const reason = {};
      reject({ reason });
      setInterval(() => (reason.added = 1), 1); // shared`,
    "beside the main thread, if a joined thread made a promise that depends on another": `
      const { resolve, reason } = new Thread(() => {
        const { promise, resolve } = Promise.withResolvers(), reason = {};
        promise.then(() => { throw reason; });
        return { resolve, reason };
      }).join();
      resolve();
      setInterval(() => (reason.added = 1), 1); // shared`,
    "by a joiner, beside the main thread": `
      const log = [];
      const reason = { get message() { return "" + log.push(1); } }; // shared
      new Thread(() => void new Thread(() => Promise.reject(reason)).join());
      log.push(2); // shared`,
    "by the main thread as a joiner, with its own value of a ThreadLocal": `
      const local = new ThreadLocal(), box = { list: [] }, own = (local.value = []);
      new Thread(() => setInterval(() =>
        box.list.push(1), 1)); // shared
      new Thread(() => Promise.reject({ get message() { box.list = local.value; return ""; } })).join();
      setInterval(() =>
        own.push(2), 1); // shared`,
    "by the main thread, if it made the promise that a thread joins": `
      const log = [], promise = Promise.reject({ get message() { return "" + log.push(1); } });
      new Thread(() => void new Thread(() => promise).join()).join();
      log.push(2);`,
    "with what a thread has added to an error of the engine": `
      new Thread(() => {
        try {
          null.x;
        } catch (error) {
          const list = (error.list = []);
          setImmediate(() =>
            list.push(1)); // shared
          throw error;
        }
      });`,
    "while a thread changes an error of the engine in a generator of the main thread": `
      const local = new ThreadLocal();
      function visit() {
        const error = local.value;
        Object.defineProperty(error, "added", { value: 1 }); // shared
      }
      const steps = (function* () { visit(); })();
      new Thread(nothing => {
        try {
          nothing.x;
        } catch (error) {
          local.value = error;
          queueMicrotask(() => void steps.next());
          throw error;
        }
      });`,
    "by the main thread, with a getter that finds what untracked code has stored after a join": `
      import { EventEmitter } from "node:events";
      const list = [];
      function note(box) {
        const log = box.log ?? [];
        log.push(1); // shared
      }
      const result = new Thread(() => {
        const box = {};
        return { box, reason: { get message() { return note(box), ""; } } };
      }).join();
      new Thread(() => void list.push(2));
      new EventEmitter().on("box", box => void (box.log = list)).emit("box", result.box);
      Promise.reject(result.reason);`,
  };
  test.each(Object.keys(programs))("%s", async name => {
    expect(await analyze(programs[name], ...flags)).toMatchObject({ missed: [], run: { exitCode: 1 } });
  });

  // The second program is too much for the second attempt, so the switch changes nothing about it.
  test.each([
    ["the library", ``, flags.includes(apart)],
    ["untracked code", `globalThis.kept = list; globalThis.kept.push(1);`, false],
  ])("after the thread has ended only if the analysis needs that: beside %s", async (_, use, endsFirst) => {
    const program = `
      new Thread(() => {
        const list = [];
        ${use}
        setInterval(() => list.push(1), 1);
        const reason = {
          get message() {
            const length = list.length;
            for (let i = 0; i < ${endsFirst ? 50 : 10_000} && list.length === length; i++) Bun.sleepSync(1);
            return list.length === length ? "unchanged" : "changed";
          },
        };
        AbortSignal.abort(reason).throwIfAborted();
      });`;
    expect((await analyze(program, ...flags)).run).toMatchObject({
      stderr: expect.stringContaining(endsFirst ? "error: unchanged" : "error: changed"),
      exitCode: 1,
    });
  });

  test.each([
    ["Worker", "new Thread(() => queueMicrotask(() => { throw new Failure(); }))"],
    ["Worker", "new Thread(() => void Promise.reject(new Failure()))"],
    ["(lose(Worker))", "new Thread(() => { throw new Failure(); })"],
  ])("with its custom inspect method in a new %s: %s", async (worker, fail) => {
    const program = `${lose}
      const list = [];
      class Failure { [Symbol.for("nodejs.util.inspect.custom")]() {
        return list.push(1) > 0; // shared
      } }
      if (Bun.isMainThread) new ${worker}(import.meta.url).onerror = event => console.log(event.message);
      else {
        new Thread(() =>
          list.length).join(); // shared
        ${fail};
      }`;
    expect(await analyze(program, ...flags)).toMatchObject({ missed: [], run: passed });
  });

  test("by the library under --unhandled-rejections", async () => {
    const program = `new Thread(() => void Promise.reject(1)).join();`;
    // The check at run time fails if the library was compiled for the main thread alone.
    const { run } = await analyze(program, "--compile-exec-argv=--unhandled-rejections=warn", ...flags);
    expect(run).toMatchObject({ stderr: expect.stringContaining("UnhandledPromiseRejectionWarning"), exitCode: 0 });
  });
});

// The analysis follows `visit` as code of the main thread, and a ThreadLocal publishes nothing.
describe.concurrent.each([
  ["a callback of the library", `import { stat } from "node:fs";`, `stat(".", visit);`],
  [
    "a reaction",
    `const gate = Promise.withResolvers(), steps = (function* () { gate.promise.then(visit); })();`,
    `steps.next(); gate.resolve();`,
  ],
  ["a generator", `const steps = (function* () { visit(); })();`, `steps.next();`],
])("a join does not hand over what a thread has left in %s", (_, head, enter) => {
  const joined = (visit: string) => `
      ${head}
      const local = new ThreadLocal(), ticks = new Int32Array(1);
      function visit() {
        const result = local.value, { list } = result;
        const change = () => (list.push(1), Atomics.add(ticks, 0, 1));
        ${visit}
      }
      const result = new Thread(() => {
        local.value = { list: [] };
        ${enter}
        return local.value;
      }).join();`;

  test("a promise that is rejected later", async () => {
    const program = `${joined("result.reject = Promise.withResolvers().reject;")}
      const reason = {};
      result.reject({ reason });
      reason.added = 1; // shared
      for (;;) await Bun.sleep(1);`;
    expect(await analyze(program)).toMatchObject({ missed: [], run: { exitCode: 1 } });
  });

  test.each([
    ["a timer", "result.timer = setTimeout(change);", "result.timer.refresh();", 2],
    ["a listener of AbortSignal.timeout()", "AbortSignal.timeout(20).onabort = change;", "", 1],
  ])("%s", async (_, visit, wake, calls) => {
    const program = `${joined(visit)}
      ${wake}
      result.list.push(2); // shared
      while (Atomics.load(ticks, 0) < ${calls}) await Bun.sleep(1);
      console.log(result.list.length === ${calls + 1});`;
    expect(await analyze(program)).toMatchObject({ missed: [], run: passed });
  });
});

describe.concurrent.each([
  ["with many objects", 600, []],
  ["with FollowCoarsely", 8, ["--aot-testing=FollowCoarsely"]],
])("a full set hides nothing %s", (_, count, flags) => {
  const others = "new Map(), ".repeat(count);
  // The flow finds it after the others.
  const last = (value: string) => `(() => (() => ${value})())()`;
  // A module that does not name Thread is followed coarsely first.
  const withoutNameOfThread = (text: string) => ({
    "main.mjs": `import { Start } from "./start.mjs"; ${text}`,
    "start.mjs": `export const Start = Thread;`,
  });
  const programs: Record<string, Program> = {
    "of a timer in a result": `
      const ticks = new Int32Array(1);
      const { list, timer } = new Thread(() => {
        const list = [];
        const timer = setTimeout(() => {
          list.push(1); // shared
          Atomics.add(ticks, 0, 1);
        });
        return [${others} ${last("({ list, timer })")}];
      }).join()[${count}];
      timer.refresh();
      list.push(2); // shared
      while (Atomics.load(ticks, 0) < 2) await Bun.sleep(1);
      console.log(list.length === 3);`,
    "of a promise that join() returns": withoutNameOfThread(`
      [${others}].pop();
      const promise = new Start(n => {
        ${"if (n++ > 8) return new Map(); ".repeat(8)}
        return ${last("Promise.reject({ inner: {} })")};
      }, 0).join();
      promise.catch(({ inner }) =>
        void (inner.added = 1)); // shared
      console.log(true);`),
    "of a getter": `
      let handed;
      const thread = new Thread(n => {
        const list = [];
        handed = { ${"get [++n]() {}, ".repeat(count)} get [n - n]() { return list.push(1); } };
        list.push(2); // shared
      }, 0);
      while (!handed);
      handed[0];
      thread.join();
      console.log(handed[0] === 3);`,
    "of an object that a thread only throws": `
      let handed;
      const thread = new Thread(() => {
        const thrown = new Map();
        handed = [${others} ${last("thrown")}];
        try { "a".replace("a", () => { throw thrown; }); } catch {}
      });
      while (!handed);
      const thrown = handed[${count}];
      thrown.set(1, 1); // shared
      console.log(!thread.join());`,
    "of an object that a thread only throws in a generator of the main thread": `
      let handed;
      function visit() {
        const thrown = new Map();
        handed = [${others} ${last("thrown")}];
        try { "a".replace("a", () => { throw thrown; }); } catch {}
      }
      const steps = (function* () { visit(); })();
      const thread = new Thread(() => void steps.next());
      while (!handed);
      const thrown = handed[${count}];
      thrown.set(1, 1); // shared
      console.log(!thread.join());`,
  };
  test.each(Object.keys(programs))("%s", async name => {
    expect(await analyze(programs[name], ...flags)).toMatchObject({ missed: [], run: passed });
  });

  test("of a function that a thread makes in a generator of the main thread", async () => {
    const program = `
      const given = new ThreadLocal(), made = new ThreadLocal(), reason = new Map();
      function visit() {
        const reject = given.value;
        made.value = () => void reject(reason);
      }
      const steps = (function* () { visit(); })();
      const fail = new Thread(() => {
        given.value = Promise.withResolvers().reject;
        steps.next();
        return [${others} ${last("made.value")}];
      }).join()[${count}];
      fail();
      reason.set(1, 1); // shared
      for (;;) await Bun.sleep(1);`;
    expect(await analyze(program, ...flags)).toMatchObject({ missed: [], run: { exitCode: 1 } });
  });
});

test.concurrent("a full set hides nothing of what a method has captured", async () => {
  const program = `
    let handed;
    const thread = new Thread(n => {
      const list = [], other = {}, own = {};
      ${["abs", "cbrt", "cos", "exp", "log", "sin", "sqrt", "tan"].map(name => `other.run = Math.${name};`).join(" ")}
      own.run = (() => () => {
        list.push(1); // shared
      })();
      handed = list;
      (n ? other : own).run();
    }, 0);
    while (!handed);
    handed.push(2);
    thread.join();
    console.log(handed.length === 2);`;
  expect(await analyze(program, "--aot-testing=FollowCoarsely")).toMatchObject({ missed: [], run: passed });
});

test.concurrent("no object hides among the elements of a typed array or a built-in prototype", async () => {
  const program = `
    const missing = [][Date.now()];
    const stores = [
      (view, value) => (view.null = value),
      (view, value) => (view[missing] = value),
      (view, value) => (view[!missing] = value),
      (view, value) => (view["FALSE".toLowerCase()] = value),
      (view, value) => Object.assign(view, { null: value }),
      (view, value) => Reflect.set({}, null, value, view),
      (view, value) => Object.defineProperty(view, missing, { value, writable: true }),
      (view, value) => value.length === 0 && view.__defineGetter__(null, () => value),
      (view, value) => new (class extends Uint8Array { null = value; })(),
      (view, value) => value.length === 0 && (Array.prototype[missing] = value),
      (view, value) => value.length === 0 && (Uint8Array.prototype[missing] = value),
    ];
    const succeeds = (store, isReplaced) => {
      const view = new Uint8Array(1);
      for (let i = 0; i < 100; i++) store(isReplaced ? view : new Uint8Array(1), i);
      try {
        store(view, []);
        return true;
      } catch (error) {
        return !(error instanceof TypeError);
      }
    };
    console.log(new Thread(() => stores.findIndex(store => succeeds(store, false) || succeeds(store, true))).join());`;
  expect((await analyze(program)).run).toEqual({ ...passed, stdout: "-1\n" });
});

test.concurrent("nothing is shared if the only thread is behind an option that no caller turns on", async () => {
  const program = `
    function alone(n) { const list = []; for (let i = 0; i < n; i++) list.push({ i }); return list.length; }
    function inParallel(n) { const threads = [0, 1].map(() => new Thread(() => n / 2)); return threads[0].join() + threads[1].join(); }
    function run(n, isParallel) { if (isParallel) return inParallel(n); return alone(n); }
    console.log(run(process.argv.length * 5, false));`;
  expect(await analyze(program)).toEqual({
    missed: [],
    needless: [],
    untracked: [],
    run: { ...passed, stdout: "10\n" },
  });
});

describe.concurrent("threads that are started out of sight", () => {
  const program = (inSight: string, start: string) => `
    function fill(list) {
      for (let i = 0; i < 20000; i++) list.push(i); // shared
    }
    ${inSight}
    const name = String.fromCharCode(84, 104, 114, 101, 97, 100).slice(Date.now() < 0), event = new Event("any");
    dispatchEvent(event);
    const list = [];
    try {
      for (const thread of [0, 1, 2, 3].map(() => ${start})) thread.join();
      console.log(list.length);
    } catch (error) {
      console.log(error.name, error.message.split(",")[0], list.length);
    }`;
  const byEvent = "new (Atomics.load(event.target, name))";
  const asksForThreads = ["--compile-exec-argv=--useJSThreads"];

  test.each([
    ["the build asks for threads", "", `${byEvent}(fill, list)`, asksForThreads],
    ["they come by a computed read of an event's target", "", "new event.target[name](fill, list)", asksForThreads],
    [
      "the function in sight comes from a table",
      "new Thread({ one: () => 1 }[process.argv[9] ?? 'one']).join();",
      `${byEvent}(fill, list)`,
      [],
    ],
    ["the program names only Lock", "new Lock().hold(() => {});", `${byEvent}(fill, list)`, asksForThreads],
    ["another function is started in sight", "new Thread(() => 1).join();", `${byEvent}(fill.bind(null, list))`, []],
    ["another bound function is", "new Thread((() => 1).bind(null)).join();", `${byEvent}(fill, list)`, []],
  ])("are refused if %s", async (_, inSight, start, flags) => {
    const { run, untracked } = await analyze(program(inSight, start), ...flags);
    expect(run).toEqual({ ...passed, stdout: "TypeError Cannot start a thread here 0\n" });
    expect(untracked).toEqual([]);
  });

  test.each([
    ["they come by a computed global", "", "new globalThis[name](fill, list)", asksForThreads],
    ["their function is started in sight too", "new Thread(fill, []).join();", `${byEvent}(fill, list)`, []],
    ...["Thread", "Thread.current"].map(holder => [
      `their function is stored on ${holder}`,
      `function work(list) { if (list) fill(list); } new Thread(work).join(); ${holder}.job = work;`,
      `${byEvent}(${holder.replace("Thread", "Atomics.load(event.target, name)")}.job, list)`,
      [],
    ]),
    ["it is bound here", "new Thread(fill, []).join();", `${byEvent}(fill.bind(null).bind(null, list))`, []],
    [
      "untracked code binds its receiver",
      "function work() { if (this) fill(this.list); } new Thread(work).join();",
      `${byEvent}(new CustomEvent("any", { detail: work }).detail.bind({ list }))`,
      [],
    ],
    ["a built-in is started in sight", "new Thread(Math.abs, 1).join();", `${byEvent}(fill, list)`, []],
  ])("lose no write if %s", async (_, inSight, start, flags) => {
    expect(await analyze(program(inSight, start), ...flags)).toMatchObject({
      missed: [],
      run: { ...passed, stdout: "80000\n" },
    });
  });
});

test.concurrent.each([
  ["a subclass", "new (class extends Thread {})(double, 21)"],
  ["a subclass with a constructor", "new (class extends Thread { constructor(n) { super(() => double(n)); } })(21)"],
  ["Reflect.construct()", "Reflect.construct(Thread, [double, 21])"],
  ["a bound constructor", "new (Thread.bind(null, double))(21)"],
  ["a function that is bound twice", "new Thread(double.bind(null).bind(null, 21))"],
  [
    "a bound method",
    "new (class { n = 21; run() { return double(this.n); } start() { return new Thread(this.run.bind(this)); } })().start()",
  ],
  ["a bound built-in", "new Thread(Math.abs.bind(null, -42))"],
  [
    "a method of Object.prototype",
    "(new Thread(Object.prototype.toString.bind([])).join(), new Thread({ double }[process.argv[9] ?? 'double'], 21))",
  ],
  ["the release of a lock", "(new Thread(await new Lock().asyncHold()).join(), [42])"],
  ["a function from a table", "new Thread({ double }[process.argv[9] ?? 'double'], 21)"],
  ["a proxy", "new Thread(new Proxy(double, {}), 21)"],
  [
    "a pool",
    "new (class { jobs = [() => double(21)]; threads = Array.from(this.jobs, job => new Thread(job)); })().threads[0]",
  ],
])("a start in sight is not refused: %s", async (_, start) => {
  const { run } = await analyze(`function double(n) { return 2 * n; } console.log(${start}.join());`);
  expect(run).toEqual({ ...passed, stdout: "42\n" });
});

test.concurrent("what a Thread holds is shared with a thread that finds itself out of sight", async () => {
  const program = `
    const name = String.fromCharCode(84, 104, 114, 101, 97, 100).slice(Date.now() < 0), event = new Event("any");
    dispatchEvent(event);
    const Found = event.target[name], gate = new Int32Array(new SharedArrayBuffer(4)), list = [];
    const thread = new Thread(() => { Atomics.wait(gate, 0, 0); for (let i = 0; i < 20000; i++) Found.current.list.push(i); });
    thread.list = list;
    Atomics.store(gate, 0, 1);
    Atomics.notify(gate, 0);
    for (let i = 0; i < 20000; i++) list.push(i); // shared
    thread.join();
    console.log(list.length);`;
  expect(await analyze(program)).toMatchObject({ missed: [], run: { ...passed, stdout: "40000\n" } });
});

test.concurrent("what a thread returns is not shared because the thread has called the library", async () => {
  const program = `
    import { readFileSync } from "node:fs";
    function work() {
      try { readFileSync("missing"); } catch {} // either
      const result = { list: [] };
      for (let i = 0; i < 100; i++) result.list.push(i);
      return result;
    }
    const results = await Promise.all([0, 1].map(() => new Thread(work).asyncJoin())); // either
    console.log(results[0].list.length); // either`;
  expect(await analyze(program)).toMatchObject({ missed: [], needless: [], run: { ...passed, stdout: "100\n" } });
});

describe.concurrent("Thread.current out of sight", () => {
  const walk = `Object.getOwnPropertyNames(root).filter(key => key[0] === "T").map(key => root[key])
      .flatMap(it => Object.getOwnPropertyNames(it).map(key => it[key])).find(it => it?.asyncJoin && !Object.hasOwn(it, "join"))`;
  const target = `const event = new Event("any"); dispatchEvent(event); const root = event.target;`;
  const heir = `const root = AbortSignal.abort({ __proto__: Thread }).reason;`;
  const race = `
    const thread = new Thread(() => { for (let i = 0; i < 20000; i++) alias.push(i); });
    for (let i = 0; i < 20000; i++) list.push(i); // shared
    thread.join();
    console.log(list.length);`;
  const joined = (find: string) =>
    `let found; const list = new Thread(() => { found = ${find}; return []; }).join(), alias = found.join();`;

  test.each([
    ["it is read of an alias too", `${target} const Alias = Thread; new Set().add(Alias.current); ${joined(walk)}`],
    [
      "it is listed",
      `Object.defineProperty(Thread, "current", { enumerable: true }); const list = (Thread.current.list = []), alias = Object.values(Thread)[0].list;`,
    ],
    ["it is inherited", `${heir} ${joined("root.current")}`],
    ["the main thread's holds a list", `${heir} const alias = (root.current.list = []), { list } = Thread.current;`],
  ])("loses no write if %s", async (_, setUp) => {
    expect(await analyze(setUp + race)).toMatchObject({ missed: [], run: { ...passed, stdout: "40000\n" } });
  });

  test.each([
    ["Map", "AbortSignal.abort({ __proto__: Map }).reason"],
    ["Uint8Array", `(await import("node:buffer")).Buffer`],
  ])("nor does a list that is inherited from %s", async (holder, heir) => {
    const program = `const list = (${holder}.pool = []), alias = ${heir}.pool; ${race}`;
    expect(await analyze(program)).toMatchObject({ missed: [], run: { ...passed, stdout: "40000\n" } });
  });

  test("is no stand-in if the program has an id of its own", async () => {
    const program = `class Job extends Thread { get id() { return "job"; } } console.log(new Job(() => Thread.current.id).join());`;
    expect((await analyze(program)).run).toEqual({ ...passed, stdout: "job\n" });
  });

  test("does not share a result for a comparison or a key in sight", async () => {
    const program = `
      import { readFileSync } from "node:fs";
      class Job extends Thread { id; } // either
      function work(main) {
        try { readFileSync("missing"); } catch {} // either
        const list = [Thread.current === main, new WeakSet([Thread.current]).has(Thread.current)]; // either
        for (let i = 0; i < 100; i++) list.push(i);
        return list;
      }
      const list = new Thread(work, Thread.current).join(); // either
      list.length = 2;
      const gate = new Int32Array(new SharedArrayBuffer(4)), job = new Job(() => (Atomics.wait(gate, 0, 0), [Thread.current === job, Thread.current.id])); // either
      Atomics.store(gate, 0, 1), Atomics.notify(gate, 0); // either
      console.log(...list, ...job.join()); // either`;
    expect(await analyze(program)).toMatchObject({
      missed: [],
      needless: [],
      run: { ...passed, stdout: "false true true undefined\n" },
    });
  });

  test("is a stand-in for a walk", async () => {
    const program = `${target}
      let found;
      const thread = new Thread(() => { found = ${walk}; const { id } = Thread.current; return id; });
      console.log(thread.join() === thread.id, found.id === thread.id, Object.isExtensible(found));
      try { found.join(); } catch (error) { console.log(error.message.split(",")[0]); }`;
    expect((await analyze(program)).run).toEqual({ ...passed, stdout: "true true false\nCannot join this thread\n" });
  });
});

test.concurrent("the console calls the toJSON() of a BigInt on a thread", async () => {
  const program = `BigInt.prototype.toJSON = function () { return this.toString(); }; new Thread(() => console.log("%j", { id: 1n })).join();`;
  expect((await analyze(program)).run).toEqual({ ...passed, stdout: '{"id":"1"}\n' });
});
