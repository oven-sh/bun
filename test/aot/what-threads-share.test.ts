// The sharing analysis (aot/facts/AOTSharing*.cpp in JavaScriptCore), through `--explain=sharing`. A line that ends in `// shared`
// has an access that can race, and the report must name it: the code for one thread would corrupt the heap there.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";
import { slot, spawned } from "./harness/commands";
import { describe, test } from "./supported";

type Program = string | Record<string, string>;

async function analyze(program: Program, ...flags: string[]) {
  const files = typeof program === "string" ? { "main.mjs": program } : program;
  using dir = tempDir("what-threads-share", files);
  const spawn = (...cmd: string[]) => slot(() => spawned(cmd, String(dir), bunEnv));
  const compile = (...more: string[]) => spawn(bunExe(), "compile", "main.mjs", ...flags, ...more);
  const build = await compile("--explain=sharing", "--outfile=main.exe");
  expect(build).toMatchObject({ exitCode: 0 });
  const report = build.stdout + build.stderr;
  const places = new Set([...report.matchAll(/^aot: sharing: [^,\n]* at ([\w.]+:\d+):/gm)].map(match => match[1]));
  const lines = Object.entries(files).flatMap(([name, text]) =>
    text.split("\n").map((line, index) => ({ text: line.trim(), isNamed: places.has(`${name}:${index + 1}`) })),
  );
  const run = await spawn(join(String(dir), "main.exe"));
  const check = await compile("--aot-testing=CheckSharingAtRunTime", "--outfile=check.exe");
  expect(check).toMatchObject({ exitCode: 0 });
  const checked = await spawn(join(String(dir), "check.exe"));
  expect(checked.stderr.match(/sharing check failed.*/g)).toBeNull();
  expect(checked.exitCode).toBe(run.exitCode);
  return {
    missed: lines.filter(line => !line.isNamed && line.text.endsWith("// shared")).map(line => line.text),
    needless: lines.filter(line => line.isNamed && !/\/\/ (shared|either)$/.test(line.text)).map(line => line.text),
    untracked: report.match(/^aot: sharing: .*(untracked code|not analyzed).*/gm) ?? [],
    run: { stdout: run.stdout, stderr: run.stderr, exitCode: run.exitCode },
  };
}

const passed = { stdout: "true\n", stderr: "", exitCode: 0 };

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
          sum += Object.keys({ ...object }).length + Object.entries(object).length + JSON.stringify(object).length + ("x" in Object.create(object));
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
      wait().then(() => // shared
        log.push(Thread.current.id)); // shared
      waitAtHome();
      const thread = new Thread(() =>
        resolve()); // shared
      log.push(0); // shared
      thread.join();
      console.log(log.filter(id => id === thread.id).length === 2); // shared`,
  };
  test.each(Object.keys(programs))("%s", async name => {
    expect(await analyze(programs[name])).toEqual({ missed: [], needless: [], untracked: [], run: passed });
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

describe.concurrent("it is found to be shared", () => {
  // Each answers with `x`.
  const tracked = `
    ({ ...{ x } }).x
    (({ y, ...rest }) => rest.x)({ x, y: 0 })
    (([, ...rest]) => rest[0])([0, x])
    (function () { return arguments[1]; })(0, x)
    ((a = x) => a)()
    ((strings, value) => value)\`\${x}\`
    ({ get y() { return this.x; }, x }).y
    (o => (o.y = x, o.x))({ set y(value) { this.x = value; } })
    ({ __proto__: { x }, m() { return super.x; } }).m()
    ({ __proto__: { set y(v) { this.x = v; } }, m() { super.y = x; return this.x; } }).m()
    (key => ({ [key]: x })[key])(Symbol())
    ({ x })[{ toString: () => "x" }]
    ({ undefined: x })[[][0]]
    ({ "-1.5": x })[-1.5]
    [x]["0"]
    (o => { for (const key in o) return o[key]; })(Object.create({ x }))
    (key => (o => (o[key] = { x }, o.x))({}))("__PROTO__".toLowerCase())
    new (class { #x = x; get #y() { return this.#x; } #m() { return this.#y; } m() { return this.#m(); } })().m()
    (class extends (class { static x = x; }) { static m() { return super.x; } }).m()
    new (class extends (class { m() { return x; } }) { m() { return super.m(); } })().m()
    new (class extends (class { constructor(o) { return o; } }) {})(x)
    new (function (v) { this.v = v; })(x).v
    (F => (F.prototype.x = x, new F().x))(function () {})
    new (class extends Array { first() { return this[0]; } })(x, 0).slice().first()
    new (class extends Map { set(k, v) { this.last = v; } })([[0, x]]).last
    (() => { try { (() => { try { throw x; } finally {} })(); } catch (e) { return e; } })()
    (r => (x instanceof { [Symbol.hasInstance](v) { r = v; } }, r))()
    (r => { { using _ = { x, [Symbol.dispose]() { r = this.x; } }; } return r; })()
    (r => { for (const _ of { [Symbol.iterator]: () => ({ next: () => ({}), return: () => (r = x) }) }) break; return r; })()
    (g => (g.next(), g.next(x).value))((function* () { yield yield; })())
    (g => (g.next(), g.throw(x).value))((function* () { try { yield; } catch (e) { return e; } })())
    (g => (g.next(), g.return(x).value))((function* () { yield* [1]; })())
    [...(function* () { yield yield* (function* () { return x; })(); })()][0]
    (function (a, b) { return b; }).bind(null, undefined)(x)
    Function.prototype.call.call(function () { return this; }, x)
    Reflect.construct(function () {}, [], Object.assign(function () {}, { prototype: { x } })).x
    Object.create(null, Object.getOwnPropertyDescriptors({ get x() { return x; } })).x
    Object.fromEntries(Object.entries({ x })).x
    [[[x]]].flat(2).concat([]).toSorted().reduce(a => a)
    new Map(new Map([[x, 0]])).keys().next().value
    [...new Set().union(new Set([x]))][0]
    new AggregateError([new Error("", { cause: x })]).errors[0].cause
    (r => (JSON.stringify([{ toJSON() { r = x; } }]), r))()
    (r => ("a".replace(/a/, () => void (r = x)), r))()
    "a".split({ [Symbol.split]: () => x })
    (view => (view.buffer.x = x, view.subarray(1).buffer.x))(new Uint8Array(2))
    (o => (Atomics.compareExchange(o, "v", null, x), Atomics.load(o, "v")))({ v: null })
    (local => (local.value = x, local.value))(new ThreadLocal())
    new Lock().hold(() => x)
    new Thread(v => v, x).join()
    await new Lock().asyncHold(async () => x)
    await Promise.resolve(x).finally(() => {}).then(null).catch(() => {})
    (await Promise.allSettled([(async () => { throw x; })()]))[0].reason
    await new Promise(() => { throw x; }).then(() => {}).catch(e => e)
    (await (async function* () { yield* [Promise.resolve(x)]; })().next()).value
    (await (async function* () {})().return(Promise.resolve(x))).value
    await new Promise(resolve => setImmediate(resolve, x))`;
  const untracked = `
    new Proxy({}, { get: () => x }).y
    Object.create(new Proxy({}, { get: (target, key, receiver) => receiver.x }), { x: { value: x } }).y
    [x].values().map(v => v).next().value
    JSON.parse("0", () => x)
    Object.assign(/a/, { exec: () => x })[Symbol.match]("a")
    (globalThis.kept = x, globalThis.kept)
    new CustomEvent("", { detail: x }).detail
    AbortSignal.abort(x).reason
    await { then: resolve => resolve(x) }
    await (class extends Promise {}).resolve(x)
    await new Promise(resolve => process.nextTick(resolve, x))
    (await Array.fromAsync([x]))[0]`;
  // Once for an object of the main thread, and once for a new object that is published by that way.
  const through = (ways: string) => `
    const boxes = [];
    const checks = [${ways
      .trim()
      .split("\n")
      .map(
        (way, i) => `
      (x => async () => { const y = ${way};
        y.written = ${JSON.stringify(way.trim())}; // shared
        return x === y; })({}),
      async () => { const x = {}; boxes[${i}] = ${way};
        x.published = ${JSON.stringify(way.trim())}; // shared
        return true; },`,
      )
      .join("")}
    ];
    console.log(await new Thread(async () => {
      for (const check of checks) if (!(await check())) return String(check);
      return true;
    }).asyncJoin());`;

  test("through the language and the built-ins", async () => {
    expect(await analyze(through(tracked))).toMatchObject({ missed: [], untracked: [], run: passed });
  });

  // The same value, as untracked code hands it back.
  const unknown = (value: string) => `new CustomEvent("", { detail: ${value} }).detail`;
  const addedByLibrary = (declarations: string, target: string, find: string) => `
    import { EventEmitter } from "node:events";
    const log = [];
    ${declarations};
    new EventEmitter().on.call(${target}, "event", () =>
      log.push(1)); // shared
    new Thread(() => ${find}._events.event()).join();
    console.log(log.length === 1);`;
  const askForSpecies = `${unknown("Object.setPrototypeOf([], Object.assign(A.prototype, { copy: [].slice }))")}.copy()`;
  const hidden = (hide: string, find: string) => `
    const list = [];
    ${hide};
    new Thread(() => {
      const found = ${find};
      found.push(1); // shared
    }).join();
    console.log(list.length === 1);`;

  const refreshedAfterJoin = (runner: string, timer: string) => `
    (${runner})(() => {
      const result = new Thread(() => {
        const log = [];
        const timer = setTimeout(() =>
          log.push(1)); // shared
        return { log, timer: ${timer} };
      }).join();
      result.timer.refresh();
      result.log.push(0); // shared
    });
    console.log(true);`;
  const programs: Record<string, Program> = {
    "through untracked code": through(untracked),
    "a function that the timer of a thread is given later": `
      import { EventEmitter } from "node:events";
      const emitter = new EventEmitter();
      const log = [];
      const box = { timer: null };
      emitter.on("timer", timer => timer._onTimeout = () =>
        log.push(1)); // shared
      const thread = new Thread(() => {
        box.timer = setTimeout(() => {});
        while (box.timer) Bun.sleepSync(1);
      });
      while (!box.timer) Bun.sleepSync(1);
      emitter.emit("timer", box.timer);
      log.push(0); // shared
      box.timer = null;
      thread.join();
      console.log(log.length === 2);`,
    "the timer of a thread that has been joined": refreshedAfterJoin("run => run()", "timer"),
    "the timer of a thread that another has joined": refreshedAfterJoin("run => new Thread(run).join()", "timer"),
    "a timer that a joined thread has left in a function": refreshedAfterJoin(
      "run => run()",
      "{ refresh: () => timer.refresh() }",
    ),
    "a timer that a joined thread has left in the library": refreshedAfterJoin(
      "run => run()",
      `new CustomEvent("", { detail: timer }).detail`,
    ),
    "a listener that a thread calls": `
      import { EventEmitter } from "node:events";
      const emitter = new EventEmitter();
      const log = [];
      emitter.on("event", () =>
        log.push(1)); // shared
      new Thread(() => emitter.emit("event")).join();
      console.log(log.length === 1); // shared`,
    "a listener for what a thread does not catch": `
      const log = [];
      process.on("unhandledRejection", () =>
        log.push(1)); // shared
      await new Thread(() => void Promise.reject(1)).asyncJoin();
      console.log(log.length === 1); // shared`,
    "a hook for stack traces": `
      const log = [];
      Error.prepareStackTrace = () =>
        log.push(1); // shared
      new Thread(() => void new Error().stack).join();
      console.log(log.length === 1); // shared`,
    "a method that untracked code adds to a built-in": `
      const log = [];
      new CustomEvent("", { detail: [] }).detail.__proto__["NOTE".toLowerCase()] = () =>
        log.push(1); // shared
      new Thread(() => [].note()).join();
      console.log(log.length === 1); // shared`,
    "a thread that evaluated text starts": `
      const log = [];
      new Lock();
      new Function("f", process.argv[2] ?? "new Thread(f).join()")(() =>
        log.push(1)); // shared
      console.log(log.length === 1); // shared`,
    "a thread that is started under a computed name": `
      const log = [];
      new Lock();
      new globalThis[(process.argv[2] ?? "T") + "hread"](() =>
        log.push(1) // shared
      ).join();
      console.log(log.length === 1); // shared`,
    "a thread that evaluated text starts with the constructor that it is given": `
      const log = [];
      new Thread(() => {}).join();
      new Function("T", "f", process.argv[2] ?? "new T(f).join()")(Thread, () =>
        log.push(1)); // shared
      console.log(log.length === 1); // shared`,
    "a function of threads that evaluated text starts with other arguments": `
      const log = [];
      const work = list =>
        list.push(1); // shared
      new Thread(work, []).join();
      new Function("f", "list", "new " + (process.argv[2] ?? "T") + "hread(f, list).join()")(work, log);
      console.log(log.length === 1); // shared`,
    "a method that a thread gives to its own regular expression": `
      const log = [];
      new Thread(() => {
        const pattern = /a/;
        pattern.exec = () => (
          log.push(1), null); // shared
        pattern.test("a");
      }).join();
      console.log(log.length === 1); // shared`,
    "one of more objects than are told apart": `
      const box = { value: null };
      new Thread(() => {
        const all = [${"Object(), ".repeat(600)}];
        const last = (() => (() => [])())();
        all[600] = last;
        box.value = all;
        last.push(1); // shared
      }).join();
      console.log(box.value[600].length === 1); // shared`,
    "a write in a later turn of the loop that starts threads": `
      const list = [];
      const start = () => new Thread(() =>
        list.length); // shared
      for (let i = 0; i < 2; i++) {
        list.push(i); // shared
        start();
      }
      console.log(true);`,
    "a write behind an await, while something else starts a thread": `
      const list = [];
      const start = () => new Thread(() => list.length);
      async function main() {
        await null;
        list.push(1); // shared
        start();
      }
      main();
      start();
      console.log(true);`,
    "a write of a module behind one that starts a thread": {
      "list.mjs": `export const list = [];`,
      "starts.mjs": `import { list } from "./list.mjs"; new Thread(() => list.length);`,
      "writes.mjs": `
        import { list } from "./list.mjs";
        list.push(1); // shared`,
      "main.mjs": `import "./starts.mjs"; import "./writes.mjs"; console.log(true);`,
    },
    "a file that throws and that a thread requires again": {
      "list.cjs": `exports.list = [];`,
      "throws.cjs": `
        const { list } = require("./list.cjs");
        if (list.push(1) === 1) // shared
          throw new Error("first");`,
      "run.cjs": `
        try { require("./throws.cjs"); } catch {}
        new Thread(() => void require("./throws.cjs")).join();
        console.log(require("./list.cjs").list.length === 2); // shared`,
      "main.mjs": `import "./run.cjs";`,
    },
    "a module that a thread loads": {
      "list.mjs": `export const list = [];`,
      "late.mjs": `
        import { list } from "./list.mjs";
        list.push(1); // shared`,
      "main.mjs": `
        import { list } from "./list.mjs";
        await new Thread(() => import("./late.mjs")).asyncJoin();
        console.log(list.length === 1); // shared`,
    },
    "the importer of a module that a thread lets go on": {
      "waits.mjs": `
        export const list = [];
        setTimeout(() =>
          list.push(1)); // shared
        await new Promise(resolve => setTimeout(() => new Thread(resolve)));`,
      "main.mjs": `
        import { list } from "./waits.mjs";
        list.push(2); // shared
        console.log(true);`,
    },
    "what a generator holds that a thread resumes": `
      function* fill(list) {
        for (;;) yield list.push(1); // shared
      }
      function run() {
        const list = [];
        const generator = fill(list);
        const thread = new Thread(() =>
          generator.next()); // shared
        list.push(2); // shared
        thread.join();
        return list.length;
      }
      console.log(run() === 2);`,
    "the value of a ThreadLocal that a listener hands on": `
      import { EventEmitter } from "node:events";
      const emitter = new EventEmitter();
      const local = new ThreadLocal();
      emitter.on("event", () => void emitter.emit("other", local.value));
      console.log(new Thread(() => {
        const list = (local.value = []);
        emitter.emit("event");
        return list.push(1); // shared
      }).join() === 1);`,
    "a result that two threads get": `
      const maker = new Thread(() => []);
      const other = new Thread(() =>
        maker.join().push(1)); // shared
      maker.join().push(2); // shared
      other.join();
      console.log(maker.join().length === 2);`,
    "a property of the current thread": `
      const thread = new Thread(() => {
        const list = [];
        Thread.current.list = list; // shared
        list.push(1); // shared
      });
      thread.join();
      console.log(thread.list.length === 1); // shared`,
    "a name beside one that is added": `
      const record = { a: 1 };
      const thread = new Thread(() =>
        record.a); // shared
      record.b = 2; // shared
      console.log(thread.join() === 1);`,
    "a view of a buffer that is detached": `
      const buffer = new ArrayBuffer(8);
      const view = new Uint8Array(buffer);
      const thread = new Thread(() => void buffer.transfer());
      view[0] = 1; // shared
      thread.join();
      console.log(view.length === 0); // shared`,
    "what a thread that nobody joins throws, and another reads": `
      const list = [1];
      process.on("uncaughtException", thrown => {
        console.log(thrown.push(2) === 2); // shared
      });
      new Thread(() => {
        return list[0]; // shared
      });
      new Thread(() => { throw list; });`,
    ...Object.fromEntries(
      ["setImmediate", "Promise.resolve().then", "(async f => f(await 0))", "new Lock().asyncHold"].map(later => [
        `what a thread that nobody joins throws, and uses after ${later}`,
        `process.on("uncaughtException", thrown => {
          console.log(thrown.push(2) > 0); // shared
        });
        new Thread(() => {
          const list = [];
          ${later}(() => {
            list.push(1); // shared
          });
          throw list;
        });`,
      ]),
    ),
    ...Object.fromEntries(
      ["", "async"].map(kind => [
        `what the main thread may print while the ${kind || "plain"} function's thread goes on`,
        `const thread = new Thread(${kind} () => {
          const list = [];
          setImmediate(() => {
            list.push(1); // shared
          });
          throw list;
        });
        await thread.asyncJoin().catch(() => console.log(true));`,
      ]),
    ),
    "what a sloppy function finds": {
      "sloppy.cjs": `
        const first = [], second = [];
        function keep(list) { this.kept = list; }
        function swap(a) { arguments[0] = second; return a; }
        exports.run = function () {
          keep(first);
          new Thread(() => {
            kept.push(1); // shared
            swap(0).push(1); // shared
          }).join();
          return first.length + // shared
            second.length; // shared
        };`,
      "main.mjs": `import { run } from "./sloppy.cjs"; console.log(run() === 2);`,
    },
    "a reaction of untracked code to a promise that a thread settles": `
      const log = [];
      const { promise, resolve } = Promise.withResolvers();
      ${unknown("promise")}.then(() =>
        log.push(1)); // shared
      new Thread(() => resolve()).join();
      console.log(log.length === 1);`,
    "a list that a helper of the compiler opens": `
      let list = [1];
      const sum = items => { let total = 0; for (const item of items) total += item; return total; };
      new Thread(() => sum(list) + sum(new Set()) + sum("")).join();
      list.push(2); // shared
      console.log(sum(list) === 3);`,
    "an object that a thread makes a prototype": `
      const map = new Map();
      const thread = new Thread(() => Object.create(map));
      map.added = 1; // shared
      console.log(thread.join().added === 1);`,
    "a write behind an await, while an outer call of the same function starts a thread": `
      const list = [];
      async function run(depth) {
        await null;
        list.push(depth); // shared
        if (depth) run(depth - 1);
        new Thread(() => list.length);
      }
      run(1);
      console.log(true);`,
    "a step of an async generator before the first thread": `
      const { promise, resolve } = Promise.withResolvers();
      async function* later() { yield await promise; }
      const generator = later();
      const first = generator.next(); // shared
      new Thread(() => resolve(true)).join();
      console.log((await first).value);`,
    "what a thread throws while it has jobs left": `
      process.on("uncaughtException", list => list.push(1));
      new Thread(() => {
        const list = [];
        setImmediate(() =>
          list.push(2)); // shared
        throw list;
      });
      console.log(true);`,
    "a listener for a promise of a thread that the main thread rejects": `
      const log = [], box = { reject: null, isRejected: false };
      process.on("unhandledRejection", () =>
        log.push(1)); // shared
      const thread = new Thread(() => {
        box.reject = Promise.withResolvers().reject;
        while (!box.isRejected);
      });
      while (!box.reject);
      box.reject();
      box.isRejected = true;
      thread.join();
      console.log(true);`,
    "what a listener finds on a rejected promise": `
      const list = [];
      process.on("unhandledRejection", (reason, promise) => console.log(promise.mine.push(1) === 1));
      Promise.reject().mine = list;
      new Thread(() =>
        list.length); // shared`,
    "a hook for stack traces that a list of names sets off": `
      const log = [];
      Error.prepareStackTrace = () =>
        log.push(1); // shared
      new Thread(() => void Object.getOwnPropertyNames(new Error())).join();
      console.log(log.length === 1);`,
    "the toJSON method of BigInts": `
      const log = [];
      BigInt.prototype.toJSON = () =>
        log.push(1); // shared
      new Thread(() => JSON.stringify([1n])).join();
      console.log(log.length === 1);`,
    "a method that is added to errors of the host": `
      const log = [];
      DOMException.prototype.note = () =>
        log.push(1); // shared
      new Thread(() => { try { atob("*"); } catch (error) { error.note(); } }).join();
      console.log(log.length === 1);`,
    "a built-in that is redefined for the library": `
      const log = [];
      Object.defineProperty(JSON, "stringify", { value: () => log.push(1) });
      new Thread(() => require("node:util").format("%j", 1)).join();
      const count = log.length; // shared
      console.log(count === 1);`,
    "what a built-in hands on from a method": `
      const list = [];
      new Thread(() =>
        list.length); // shared
      console.log(Date.prototype.toJSON.call({ toISOString: () => list }).push(1) === 1);`,
    "a name beside a field that is added again": `
      const record = { a: 1, b: 2 };
      delete record.a;
      const thread = new Thread(() =>
        record.b); // shared
      record.a = 1;
      console.log(thread.join() === 2);`,
    "a delete from the prototype of an untracked object": `
      const defaults = { a: 1 };
      const heir = ${unknown("Object.create(defaults)")};
      new Thread(() =>
        defaults.a); // shared
      console.log(delete Object.getPrototypeOf(heir).a);`,
    "what the library adds to the prototype of an untracked object": `
      import { EventEmitter } from "node:events";
      const base = {}, log = [];
      EventEmitter.prototype.on.call(Object.getPrototypeOf(${unknown("Object.create(base)")}), "event", () =>
        log.push(1)); // shared
      new Thread(() => base._events.event()).join();
      console.log(log.length === 1);`,
    "a property of a method of an untracked object": hidden(
      `class A { m() {} } ${unknown("new A()")}.m.list = list`,
      `new A().m.list`,
    ),
    "a property of a built-in method of an untracked object": hidden(`${unknown("[]")}.at.list = list`, `[].at.list`),
    "a property of a class of the host": hidden(`${unknown("URL")}.list = list`, `URL.list`),
    "a property of a built-in that an untracked function is called on": hidden(
      `Reflect.apply(${unknown("function () { this.mine = list; }")}, Math, [])`,
      `Math.mine`,
    ),
    "a prototype that a generator function gets under a computed name": hidden(
      `function* g() {} g["PROTOTYPE".toLowerCase()] = { list }`,
      `g().list`,
    ),
    "a private field of a template object": hidden(
      `class Stamp extends (class { constructor(o) { return o; } }) { #list = list; static of = o => o.#list; }
      const strings = () => (strings => strings)\`\`;
      new Stamp(strings())`,
      `Stamp.of(strings())`,
    ),
    "what the library adds to a method": addedByLibrary(`class A { m() {} }`, `${unknown("new A()")}.m`, `new A().m`),
    "what the library adds to a built-in": addedByLibrary(``, `Math`, `Math`),
    "what the library adds to a prototype that is read under a computed name": addedByLibrary(
      `const base = {}`,
      `${unknown("Object.create(base)")}["__PROTO__".toLowerCase()]`,
      `base`,
    ),
    "what an untracked method of arrays adds to a method": hidden(
      `class A { m() {} } const all = ${unknown("[new A()]")}; try { all.push.call(all[0].m, list); } catch {}`,
      `new A().m[0]`,
    ),
    "a property of the new.target that untracked code passes": hidden(
      `class A { static [Symbol.species] = function () { new.target.mine = list; }; } ${askForSpecies}`,
      `A[Symbol.species].mine`,
    ),
    "a property that a static getter adds for untracked code": hidden(
      `class A { static get [Symbol.species]() { this.mine = list; } } ${askForSpecies}`,
      `A.mine`,
    ),
    "what a typed array inherits under null": hidden(
      `class View extends Uint8Array { get null() { return list; } }`,
      `new View().null`,
    ),
    "what an untracked typed array comes to inherit under null": hidden(
      `const view = new Uint8Array(1); Object.setPrototypeOf(${unknown("view")}, { null: list })`,
      `view.null`,
    ),
    "a key out of a String object": hidden(`const o = { x: list }`, `o[new String("x")[0]]`),
    "a key out of the descriptors of a function": hidden(
      `const o = { f: list }, f = () => {}`,
      `o[Object.getOwnPropertyDescriptors(f).name.value]`,
    ),
  };
  test.each(Object.keys(programs))("%s", async name => {
    expect(await analyze(programs[name])).toMatchObject({ missed: [], run: passed });
  });
});

describe.concurrent("an error that nothing handles is printed", () => {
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
  };
  test.each(Object.keys(programs))("%s", async name => {
    expect(await analyze(programs[name])).toMatchObject({ missed: [], run: { exitCode: 1 } });
  });

  test("by the library under --unhandled-rejections", async () => {
    const program = `new Thread(() => void Promise.reject(1)).join();`;
    // The check at run time fails if the library was compiled for the main thread alone.
    const { run } = await analyze(program, "--compile-exec-argv=--unhandled-rejections=warn");
    expect(run).toMatchObject({ stderr: expect.stringContaining("UnhandledPromiseRejectionWarning"), exitCode: 0 });
  });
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

describe.concurrent("the library on a thread", () => {
  // The main thread keeps changing what it has handed to the library.
  const besideMain = (head: string, body: string) => `
    import { EventEmitter } from "node:events";
    ${head}
    const emitter = new EventEmitter();
    const config = { list: [] };
    emitter.on("change", it => it.list.push(1));
    const threads = [0, 1].map(() => new Thread(async () => {
      const own = [];
      ${body}
    }).asyncJoin());
    emitter.emit("change", config);
    config.list.push(2);
    console.log((await Promise.all(threads)).every(result => result === true) && config.list.length === 2);`;

  const programs: Record<string, [head: string, body: string]> = {
    "timers and ticks": [
      `import { setTimeout as sleep } from "node:timers/promises";
      function note(list, done) { done(list.push({})); }`,
      `await new Promise(done => setTimeout(note, 1, own, done));
      await new Promise(done => process.nextTick(note, own, done));
      await new Promise(done => { const timer = setInterval(() => (clearInterval(timer), note(own, done)), 1); });
      return (await sleep(1, own)).length === 3;`,
    ],
    "fetch and Bun.serve": [
      ``,
      `using server = Bun.serve({ port: 0, fetch: async request => Response.json([own.push(await request.json())]) });
      const response = await fetch(server.url, { method: "POST", body: "{}", headers: { a: "b" }, signal: new AbortController().signal });
      return (await response.json())[0] === own.length && response.headers.has("content-type");`,
    ],
    "Bun.file, the console and the process": [
      `const name = process.argv.slice(2)[0] ?? "main.mjs", path = process.env.PATH;`,
      `own.push(await Bun.file(name).text(), structuredClone({ own }), import.meta.dirname);
      process.stdout.write("");
      if (!own.length) console.log(own);
      return own[0].includes("Thread") && process.env.PATH?.length === path?.length;`,
    ],
    "node:fs and node:path": [
      `import fs, { readFileSync } from "node:fs";
      import * as path from "node:path";
      import { readFile } from "node:fs/promises";
      const names = fs.readdirSync(".").filter(name => name.endsWith(".mjs")), options = { encoding: "utf8" };`,
      `for (const name of names) {
        own.push(readFileSync(path.join(".", name), options), await readFile(name, options), await fs.promises.readFile(name, "utf8"));
        own.push(await new Promise(done => fs.readFile(path.parse(name).base, "utf8", (error, text) => done(text))));
        try { require("node:fs").statSync(name + path.sep + "none"); } catch (error) { if (!error.code) return false; }
      }
      return own.length === 4 && own.every(text => text.length === fs.statSync("main.mjs").size);`,
    ],
    "node:crypto, node:zlib and node:os": [
      `import { createHash, randomUUID } from "node:crypto";
      import { gzipSync, gunzipSync } from "node:zlib";
      import os from "node:os";
      const cpus = os.cpus(), cores = os.availableParallelism() + cpus.length, id = randomUUID();`,
      `own.push(createHash("md5").update(gunzipSync(gzipSync(id + os.EOL + os.tmpdir()))).digest("hex"));
      if (cpus.length && !("value" in Object.getOwnPropertyDescriptor(cpus[0], "model"))) return false;
      return own[0].length === 32 && cores > 0 && crypto.randomUUID() !== id;`,
    ],
    "node:events and node:stream": [
      `import { Readable, Transform, Writable } from "node:stream";
      import { pipeline } from "node:stream/promises";
      class Wrap extends Transform { _transform(item, encoding, done) { done(null, { item }); } }`,
      `const mine = new EventEmitter().on("item", item => own.push(item));
      const sink = new Writable({ objectMode: true, write: (item, encoding, done) => done(void mine.emit("item", item)) });
      await pipeline(Readable.from([1, 2]), new Wrap({ objectMode: true }), sink);
      return own[1].item === 2;`,
    ],
    "node:http": [
      `import http from "node:http";
      import { once } from "node:events";`,
      `const server = http.createServer((request, response) => response.writeHead(200, { connection: "close" }).end(request.url));
      await once(server.listen(0), "listening");
      const response = await new Promise(done => http.get({ port: server.address().port, path: "/a" }, done));
      for await (const chunk of response) own.push(chunk);
      server.close();
      return own.join("") === "/a";`,
    ],
    "the name and the length of a callback": [
      `function work(a, b) {} work.limit = 1;
      function renamed(a) {} Object.defineProperty(renamed, "name", { value: "other" }); delete renamed.length;`,
      `const mine = new EventEmitter().on("job", job => own.push(job.name, job.length));
      mine.emit("job", work);
      mine.emit("job", renamed);
      return own.join() === "work,2,other,0";`,
    ],
    "built-ins that have no model": [
      ``,
      `own.push(...[1].values().map(n => ({ n })), JSON.parse("{}", (key, value) => value), await { then: done => done({}) });
      return new Proxy(own, {}).length === 3 && new Intl.NumberFormat("en").format(1) === "1";`,
    ],
  };
  test.each(Object.keys(programs))("shares nothing: %s", async name => {
    const program = besideMain(...programs[name]);
    expect(await analyze(program)).toEqual({ missed: [], needless: [], untracked: [], run: passed });
  });

  // Evaluated text could replace whatever the threads call, so that is locked. decodeURI() keeps the build from compiling the text.
  const besideText = (head: string) => `
    import fs from "node:fs";
    import path from "node:path";
    import crypto, { createHash } from "node:crypto";
    const evaluate = (text, ...values) => new Function("a", "b", decodeURI('"use strict";' + text))(...values);
    const refuses = text => evaluate("const get = process.getBuiltinModule; try { " + text + " } catch (error) { return error instanceof TypeError; }");
    const check = (value, what) => { if (!value) throw new Error(what); };
    const list = [];
    const counted = original => function (...values) { list.push(1); return original.apply(this, values); };
    evaluate("", list, console);
    ${head}
    const threads = [0, 1].map(() => new Thread(() => {
      const text = fs.readFileSync(path.join(".", "main.mjs"), "utf8").trim();
      if (!text) console.info(text);
      return createHash("md5").update(text).update(fs.readFileSync("main.mjs")).digest("hex").length;
    }));
    list.push(1); ${head.includes("counted") ? "// shared" : ""}
    console.log(threads.every(thread => thread.join() === 32));`;

  const locked = {
    "what the threads call cannot be replaced": `
      for (const place of ["get('fs').readFileSync", "get('path').join", "get('path').win32.join", "get('crypto').createHash",
        "get('crypto').Hash.prototype.update", "get('crypto').createHash('md5').constructor.prototype", "console.info"])
        check(refuses(place + " = () => {}") && refuses("delete " + place), place);
      check(refuses("const it = get('crypto').createHash('md5'); it[Object.getOwnPropertySymbols(it)[0]].__proto__.digest = 1"));`,
    "anything else can": `check(!refuses("get('fs').statSync = get('path').parse = get('fs').added = console.debug = () => {}"));`,
    "a method can be shadowed": `
      check(!refuses("get('crypto').createHash('md5').update = Object.create(get('crypto').Hash.prototype).digest = () => {}"));
      check(evaluate("const heir = Object.create(process.getBuiltinModule('fs')); heir.readFileSync = 1; return heir.readFileSync === 1"));`,
    "a setter above a hash does not run": `
      evaluate("Object.defineProperty(process.getBuiltinModule('stream').prototype, '_options', { set() { throw 1; } })");`,
  };
  test.each(Object.entries(locked))("shares nothing beside evaluated text: %s", async (_, head) => {
    expect(await analyze(besideText(head))).toEqual({ missed: [], needless: [], untracked: [], run: passed });
  });

  const wrap = `const wrap = (object, name) => Object.defineProperty(object, name, { value: counted(object[name]) });`;
  const open = {
    "an assignment": `fs.readFileSync = counted(fs.readFileSync);`,
    "a wrapper under a computed name": `${wrap} wrap(fs, "readFileSync".trim());`,
    "a wrapper of a method": `${wrap} wrap(crypto.Hash.prototype, "update".trim());`,
    "a wrapper of the console as an untracked value": `${wrap} wrap(evaluate("return console"), "info");`,
    "an assignment to an untracked value": `const it = evaluate("return process.getBuiltinModule('path')"); it.join = counted(it.join);`,
    "a wrapper of a module that is found by name": `${wrap} wrap(process.getBuiltinModule(decodeURI("fs")), "readFileSync");`,
    "wrappers for a list of names": `${wrap} for (const name of ["debug", "info", "warn", "error"]) wrap(evaluate("return console"), name);`,
    "text that is given the class": `evaluate("a.prototype.update = b(a.prototype.update)", crypto.Hash, counted);`,
    "an assignment to an alias": `const it = evaluate("return process.getBuiltinModule('path')"); it.win32 = it.posix;`,
    "text that is given the module": `evaluate("a.readFileSync = b(a.readFileSync)", fs, counted);`,
    "a copy of the descriptors": `
      const copy = Object.defineProperties({}, Object.getOwnPropertyDescriptors(fs));
      copy.readFileSync = counted(copy.readFileSync);`,
    "an object that inherits from the module": `Object.create(fs).readFileSync = counted(fs.readFileSync);`,
  };
  test.each(Object.entries(open))("locks nothing against %s", async (_, head) => {
    expect(await analyze(besideText(head))).toMatchObject({ missed: [], run: passed });
  });

  test("shares what goes through a patch that the library makes on a global", async () => {
    const program = `
      import { mock } from "node:test";
      const list = [];
      mock.method(console, "info", () => list.push(1));
      const thread = new Thread(() => console.info());
      list.push(2); // shared
      thread.join();
      console.log(list.length === 2);`;
    expect(await analyze(program)).toMatchObject({ missed: [], run: passed });
  });

  const withLog = ([head, body]: [string, string]) =>
    besideMain(
      `const log = [];
      const note = () => void log.push(1); // ${/[^"]note\b/.test(" " + head + body) ? "shared" : "either"}
      ${head}`,
      `${body}
      return log.length > 0; // shared`,
    );
  const narrow: typeof programs = {
    "a listener for warnings": [
      `process.removeAllListeners("warning"); process.on("warning", note);`,
      `process.emitWarning("w"); await new Promise(done => setImmediate(done));`,
    ],
    "a subscriber of a channel": [
      `import { subscribe } from "node:diagnostics_channel"; import net from "node:net";
      subscribe("net.client.socket", note);`,
      `net.connect({ path: "none" }).on("error", () => {});`,
    ],
    "a patched export": [`import fs from "node:fs"; fs.readFileSync = note;`, `fs.readFileSync("none");`],
    "an export that is patched under another name": [
      `import fs from "node:fs"; import promises from "node:fs/promises"; fs.promises.stat = note;`,
      `promises.stat("none");`,
    ],
    "a patched method": [`EventEmitter.prototype.eventNames = note;`, `new EventEmitter().eventNames();`],
    "an option of all calls": [
      `import { inspect } from "node:util"; inspect.defaultOptions.sorted = note;`,
      `inspect({ a: 1, b: 2 });`,
    ],
  };
  test.each(Object.keys(narrow))("shares only what goes through %s", async name => {
    expect(await analyze(withLog(narrow[name]))).toEqual({ missed: [], needless: [], untracked: [], run: passed });
  });

  const lose = `const lose = detail => new CustomEvent("", { detail }).detail;`;
  const wide: typeof programs = {
    "a module that is patched under a computed name": [
      `import fs from "node:fs"; ((object, name) => (object[name] = note))(fs, "statSync".trim());`,
      `fs.statSync("none");`,
    ],
    "a module that untracked code is given": [
      `import fs from "node:fs"; ${lose} lose(fs).statSync = note;`,
      `fs.statSync("none");`,
    ],
    "a module that is found by name": [
      `import path from "node:path"; process.getBuiltinModule("path".trim()).join = note;`,
      `path.join();`,
    ],
    "a module that is imported later": [
      `import path from "node:path"; (await import("node:path")).default.join = note;`,
      `path.join();`,
    ],
    "an accessor on a module": [
      `import path from "node:path"; Object.defineProperty(path, "sep", { get: note });`,
      `own.push(path.sep);`,
    ],
    "an object on a module": [`import path from "node:path"; path.kept = log;`, `path.kept.push(1); // shared`],
    "the prototype of an instance": [
      `Object.getPrototypeOf(new EventEmitter()).eventNames = note;`,
      `new EventEmitter().eventNames();`,
    ],
    "a method that is called on a prototype": [
      `Object.getPrototypeOf(new EventEmitter()).on("note", note);`,
      `Object.getPrototypeOf(new EventEmitter()).emit("note");`,
    ],
    "a method that is called on what a computed name finds": [
      `const name = "__PROTO__".toLowerCase(); new EventEmitter()[name].on("note", note);`,
      `new EventEmitter()[name].emit("note");`,
    ],
    "an element that is pushed on a prototype of the program": [
      `${lose} class List extends Array {} lose(new List()).__proto__.push(log);`,
      `new List()[0].push(1); // shared`,
    ],
    "an object that a getter leaves on a prototype": [
      `import { ServerResponse } from "node:http"; ServerResponse.prototype.socket.on("note", note);`,
      `ServerResponse.prototype.socket.emit("note");`,
    ],
    "an object that a getter leaves on the prototype of an instance": [
      `import { ServerResponse } from "node:http"; new ServerResponse({}).__proto__.socket.on("note", note);`,
      `new ServerResponse({}).__proto__.socket.emit("note");`,
    ],
    "a list that a class of the library has": [
      `import { PerformanceObserver } from "node:perf_hooks"; const list = PerformanceObserver.supportedEntryTypes; list.push(log);`,
      `list.at(-1).push(1); // shared`,
    ],
    "a constructor that is called as a method of its module": [
      `import http from "node:http"; try { http.IncomingMessage(log); } catch {}`,
      `http.socket.push(1); // shared`,
    ],
    "a function that the library takes for an object": [
      `import { ServerResponse } from "node:http"; const socket = () => {};
      new Thread(() => { try { new ServerResponse({}).assignSocket(socket); } catch {} }).join();
      socket._httpMessage.on("note", note);`,
      `socket._httpMessage.emit("note");`,
    ],
    "a property of a method": [`new EventEmitter().on.kept = log;`, `new EventEmitter().on.kept.push(1); // shared`],
    "a property that threads give to a method": [
      ``,
      `note(); new EventEmitter().on.kept ??= own;
      own.push(1); // shared`,
    ],
    "a method that is added to a built-in": [`Array.prototype.note = note;`, `new EventEmitter().eventNames().note();`],
    "the prototype of the environment": [
      `Object.setPrototypeOf(process.env, { kept: log });`,
      `process.env.kept.push(1); // shared`,
    ],
    "the list of arguments": [`process.argv[0] = log;`, `process.argv[0].push(1); // shared`],
    "a listener on the process as an untracked value": [
      `${lose} lose(process).on("unhandledRejection", note);`,
      `Promise.reject(1); await Bun.sleep(1);`,
    ],
    "a listener of standard output": [`process.stdout.on("note", note);`, `process.stdout.emit("note");`],
    "the agent of a request": [
      `import http from "node:http";
      const agent = () => http.get({ socketPath: "none" }).on("error", () => {}).agent;
      agent().on("note", note);`,
      `agent().emit("note");`,
    ],
    "an asynchronous hook": [
      `import { createHook } from "node:async_hooks"; createHook({ init: note }).enable();`,
      `process.nextTick(() => {});`,
    ],
    "the store that a thread starts with": [
      `import { AsyncLocalStorage } from "node:async_hooks"; const storage = new AsyncLocalStorage(); storage.enterWith(log);`,
      `storage.getStore().push(1); // shared`,
    ],
    "an emitter that a thread makes for all": [
      `let common;`,
      `(common ??= new EventEmitter()).on("note", () =>
        note(own.push(1))).emit("note"); // shared`,
    ],
    "an object of the main thread that a thread emits": [
      ``,
      `new EventEmitter().on("note", list =>
        list.push(1)).emit("note", log); // shared`,
    ],
    "an object that a thread emits and then publishes": [
      ``,
      `const mine = new EventEmitter().on("note", list =>
        list.push(1)); // shared
      log.push(own); mine.emit("note", own);`,
    ],
    "what an object of the host hands to every thread": [
      `const controller = new AbortController(); controller.signal.addEventListener("abort", () => {}); controller.abort(log);`,
      `controller.signal.reason.push(1); // shared`,
    ],
    "the parameters of a URL": [
      `const url = new URL("http://a/");`,
      `note(url.searchParams.append("a", "b")); // shared`,
    ],
    "an import from a module without marks": [
      `import { create } from "node:domain"; const box = { run() {} }; create().bind(it => (it.run = note))(box);`,
      `box.run();`,
    ],
    "an import from a module that reaches other threads": [
      `import { MessageChannel } from "node:worker_threads"; const box = { run() {} };
      Object.assign(new MessageChannel(), { box }).box.run = note;`,
      `box.run();`,
    ],
    "a class that a module exports": [
      `import fs from "node:fs"; fs.Stats.prototype.isFile = note;`,
      `fs.statSync(".").isFile();`,
    ],
    "a global that is patched as an export": [
      `import { performance as same } from "node:perf_hooks"; same.now = note;`,
      `performance.now();`,
    ],
    "a global function that is changed as an export": [
      `import timers from "node:timers"; timers.setTimeout.kept = note;`,
      `setTimeout.kept();`,
    ],
    "a module that is patched as an export": [
      `import util from "node:util"; import types from "node:util/types"; util.types.isDate = note;`,
      `types.isDate();`,
    ],
    "an export that is changed as a global": [
      `import { webcrypto } from "node:crypto"; crypto.kept = log;`,
      `webcrypto.kept.push(1); // shared`,
    ],
    "the prototype of an export": [
      `import { webcrypto } from "node:crypto"; Object.getPrototypeOf(webcrypto).randomUUID = note;`,
      `crypto.randomUUID();`,
    ],
    "the value of a module": [`import path from "node:path"; path.valueOf().join = note;`, `path.join();`],
    "a patch that the library makes": [
      `import util from "node:util"; class Base { note() { note(); } } util.inherits(EventEmitter, Base);`,
      `new EventEmitter().note();`,
    ],
    "a method that is borrowed for standard output": [
      `Reflect.apply(EventEmitter.prototype.on, process.stdout, ["note", note]);`,
      `process.stdout.emit("note");`,
    ],
    "a method that is borrowed for an export": [
      `import { ok } from "node:assert"; EventEmitter.prototype.on.call(ok, "note", note);`,
      `EventEmitter.prototype.emit.call(ok, "note");`,
    ],
    "a function that is an emitter": [
      `function bus() {} Object.setPrototypeOf(bus, EventEmitter.prototype);`,
      `note(); bus.on("note", () =>
        own.push(1)).emit("note"); // shared`,
    ],
    "a function that a listener changes": [
      `function table() {} table.size = 1;`,
      `note(); new EventEmitter().on("note", it => delete it.size).emit("note", table);
      own.push(table.size); // shared`,
    ],
    "a function that a listener asks for its prototype": [
      `function work() {} work.limit = 1;`,
      `note(); new EventEmitter().on("note", it =>
        it.prototype // shared
      ).emit("note", work);
      own.push(work.limit); // shared`,
    ],
    "an error that the library throws back": [
      ``,
      `note(); const error = new Error();
      setImmediate(() =>
        error.count = 1); // shared
      if (own.length) new EventEmitter().emit("error", error);`,
    ],
    "a warning of an export that has a row": [
      `import { hash } from "node:crypto"; process.removeAllListeners("warning"); process.on("warning", note);`,
      `hash("shake128", "a"); while (!log.length) await Bun.sleep(1);`,
    ],
    "a method that a hash is given": [
      `import { createHash } from "node:crypto";`,
      `const hash = createHash("md5"); hash.update("a").digest = note; hash.digest("hex");`,
    ],
    "the prototype of a hash": [
      `import { createHash } from "node:crypto"; Object.getPrototypeOf(createHash("md5")).digest = note;`,
      `createHash("md5").digest("hex");`,
    ],
    "a flag on a prototype": [
      `setImmediate(() => (EventEmitter.prototype.stop = true));`,
      `note(); const mine = new EventEmitter();
      while (!mine.stop); // shared`,
    ],
    "a primitive on a method": [
      `setImmediate(() =>
        new EventEmitter().on.count); // shared`,
      `note(); const { on } = new EventEmitter(); on.count = 1; delete on.count;`,
    ],
    "what a traced function returns": [
      `import { tracingChannel } from "node:diagnostics_channel";
      const state = { done: false }, same = tracingChannel("a").traceSync(() => state);
      setImmediate(() =>
        state.done = true); // shared`,
      `note(); while (!same.done);`,
    ],
    "the agent in a copy of a request": [
      `import http from "node:http";
      const agent = () => ({ ...http.get({ socketPath: "none" }).on("error", () => {}) }).agent;
      agent().on("note", note);`,
      `agent().emit("note");`,
    ],
    "the options that a custom inspect function finds": [
      `import { inspect } from "node:util";
      Bun.inspect({ [Symbol.for("nodejs.util.inspect.custom")]: (depth, options, it) => void (it.defaultOptions.sorted = note) });`,
      `inspect({ a: 1, b: 2 });`,
    ],
    "another list of arguments": [`process.argv = [log];`, `Bun.argv[0].push(1); // shared`],
    "the reason that the main thread gives to a promise of another": [
      `const rejecters = [];
      process.on("unhandledRejection", reason =>
        note(reason.list.push(1))); // shared
      const timer = setInterval(() => {
        if (!rejecters.length) return;
        const list = [];
        rejecters[0]({ list });
        clearInterval(timer);
        list.push(2); // shared
      }, 1);`,
      `rejecters.push(Promise.withResolvers().reject); while (!log.length) await Bun.sleep(1);`,
    ],
  };
  for (const [way, left, use] of [
    ["a call", `controller`, `abort()`],
    ["a generator", `(function* () { controller.abort(); })()`, `next()`],
    [
      "a promise",
      `(it => (Array.fromAsync([it.promise], () => controller.abort()), it))(Promise.withResolvers())`,
      `resolve()`,
    ],
    ["a proxy", `new Proxy({}, { get() { controller.abort(); } })`, `name`],
  ]) {
    wide[`a listener that a joined thread has left behind, and ${way}`] = [
      `const { list, left } = new Thread(() => {
        const list = [], controller = new AbortController();
        controller.signal.addEventListener("abort", () =>
          list.push(1)); // shared
        return { list, left: ${left} };
      }).join();
      left.${use};
      list.push(2); // shared`,
      `note();`,
    ];
  }
  test.each(Object.keys(wide))("shares what goes through %s", async name => {
    expect(await analyze(withLog(wide[name]))).toMatchObject({ missed: [], run: passed });
  });
});

describe.concurrent("threads beside text that can lay hooks", () => {
  // The text gets a list that the main thread keeps changing, and note(), which adds to it.
  const besideHooks = (text: string, body: string, head = "") => `
    ${text.includes("diagnostics_channel") ? `import "node:diagnostics_channel";` : ""}
    ${head}
    const list = [];
    const note = (...values) => void list.push(values.join(":"));
    const server = Bun.serve({ port: 0, fetch: async request => Response.json({ items: [{ text: await request.text() }] }) });
    const url = "http://localhost:" + server.port;
    new Function("list", "note", "get", decodeURI(${JSON.stringify(text)}))(list, note, process.getBuiltinModule);
    const threads = [0, 1].map(() => new Thread(async () => {
      const own = [];
      ${body}
    }).asyncJoin());
    list.push("main"); ${head && "// shared"}
    const results = await Promise.all(threads);
    await new Promise(done => setImmediate(done));
    server.stop(true);
    console.log(results.join(), [...new Set(list)].sort().join());`;
  const unshared = (run: object) => ({ missed: [], needless: [], untracked: [], run: { ...passed, ...run } });
  const warning = (what: string) =>
    `warn: ${what}, because the build did not see it being installed. To run hooks on threads, ` +
    `write process.on("uncaughtExceptionMonitor", () => {}) in code that is compiled.\n`;

  const uses = {
    timers: `
      await new Promise(done => setTimeout(list => done(list.push({})), 1, own).refresh());
      await new Promise(done => { const timer = setInterval(() => own.push({}) > 2 && done(clearInterval(timer)), 1); });
      await new Promise(done => setImmediate(done));
      clearTimeout(setTimeout(() => {}, 1e6).unref());
      return own.length === 3;`,
    ticks: `return (await new Promise(done => process.nextTick((list, item) => done(list.push(item)), own, {}))) === 1;`,
    fetch: `
      const response = await fetch(url, { method: "POST", headers: { a: "b" }, body: JSON.stringify([1]) });
      if (!response.ok) throw new Error("HTTP " + response.status);
      own.push(...(await response.json()).items.map(item => item.text));
      return own[0] === "[1]" && response.headers.has("content-type");`,
    "what is made of a response": `
      const address = new URL(url);
      address.searchParams.set("a", "b");
      const { items } = await (await fetch(address, { method: "POST", body: url })).json();
      await new Promise(done => setTimeout(done, items.length));
      if (items.length > 1) console.log(items);
      return (await fetch(items[0].text)).ok;`,
    "a fetch that fails": `
      const controller = new AbortController();
      controller.abort();
      try { await fetch(new URL(url), { signal: controller.signal, headers: new Headers() }); }
      catch (error) { return error.name === "AbortError"; }`,
  };
  test.each(Object.entries(uses))("share nothing for %s", async (_, body) => {
    expect(await analyze(besideHooks("", body))).toEqual(unshared({ stdout: "true,true main\n" }));
  });

  const copied = "A listener for uncaught errors gets a copy of a thread's error, on the main thread";
  const noteError = `error => note(error instanceof RangeError, error.message, error.code, error.cause.message)`;
  const error = `Object.assign(new RangeError("a", { cause: new Error("c") }), { code: "b" })`;
  const hooks: Record<string, [text: string, body: string, warns: string, notes: string, notesIfSeen: string]> = {
    "an asynchronous hook": [
      `get("async_hooks").createHook({ init: (id, type, trigger, tick) => tick.args?.[0] === 7 && note("tick") }).enable()`,
      `process.nextTick(() => {}, 7);`,
      "A hook of node:async_hooks does not run on threads",
      "main",
      "main,tick",
    ],
    "a subscriber": [
      `get("diagnostics_channel").subscribe("undici:request:create", () => note("request"))`,
      `await (await fetch(url)).text();`,
      "A subscriber of node:diagnostics_channel does not see fetch() on threads",
      "main",
      "main,request",
    ],
    "a hook for stacks": [
      `Error.prepareStackTrace = () => note("stack")`,
      `own.push(new Error().stack);`,
      "Error.prepareStackTrace does not run on threads",
      "main",
      "main,stack",
    ],
    "a listener for exceptions": [
      `process.on("uncaughtException", ${noteError})`,
      `setTimeout(() => { throw ${error}; });`,
      copied,
      "main,true:a:b:c",
      "main,true:a:b:c",
    ],
    "a listener for rejections": [
      `process.on("unhandledRejection", ${noteError})`,
      `Promise.reject(${error});`,
      copied,
      "main,true:a:b:c",
      "main,true:a:b:c",
    ],
  };
  test.each(Object.entries(hooks))("warn once of %s", async (_, [text, body, warns, notes]) => {
    const stderr = warns === copied ? expect.stringContaining("RangeError: a") : warning(warns);
    const result = await analyze(besideHooks(text, body));
    expect(result.run.stderr.match(/^warn: .*\n/gm)).toEqual([warning(warns)]);
    expect(result).toEqual(unshared({ stdout: `, ${notes}\n`, stderr }));
  });
  test.each(Object.entries(hooks))("run %s if the build sees any", async (_, [text, body, , , notes]) => {
    const program = besideHooks(text, body, `process.on("uncaughtExceptionMonitor", () => {});`);
    expect(await analyze(program)).toMatchObject({ missed: [], run: { ...passed, stdout: `, ${notes}\n` } });
  });

  test("leave a warning to the main thread", async () => {
    const text = `process.removeAllListeners("warning"); process.on("warning", it => note(it.name))`;
    const run = { stdout: ", TimeoutOverflowWarning,main\n" };
    expect(await analyze(besideHooks(text, `setTimeout(() => {}, 2 ** 32);`))).toEqual(unshared(run));
  });

  test("have what they look for locked", async () => {
    const text = `"use strict";
      let withCode;
      try { process.nextTick(); } catch (error) { withCode = Object.getPrototypeOf(error); }
      for (const [object, name] of [[Array.prototype, "items"], [Error.prototype, "code"], [DOMException.prototype, "code"],
        [withCode, "code"], [Array.prototype, "other"]]) {
        try { Object.defineProperty(object, name, { value: note, configurable: true }); note(name); } catch {}
      }
      try { Object.setPrototypeOf(Error.prototype, {}); note("link"); } catch {}
      note(Object.assign(new Error(), { code: "shadowed" }).code);`;
    const body = `
      return fetch(url).then(it => it.json()).then(it => it.items.length, error => error.code);`;
    expect(await analyze(besideHooks(text, body))).toEqual(unshared({ stdout: "1,1 main,other,shadowed\n" }));
  });

  test.each([
    ["is free", "await thread.asyncJoin()", "exit 1\n"],
    ["is blocked", "thread.join()", ""],
  ])("end the process with an error when the main thread %s", async (_, wait, stdout) => {
    const program = `
      new Function(decodeURI("process.on('exit', code => console.log('exit ' + code))"))();
      const thread = new Thread(() => void setTimeout(() => { throw "of a timer"; }));
      ${wait};
      console.log("not reached");`;
    const stderr = expect.stringMatching(/of a timer[^]*warn: An "exit" listener/);
    expect(await analyze(program)).toEqual(unshared({ stdout, stderr, exitCode: 1 }));
  });

  const evaluating = (text: string, ...names: string[]) =>
    `new Function("${names}", decodeURI(${JSON.stringify(text)}))(${names})`;
  const failingTimer = `new Thread(() => void setTimeout(() => { throw new Error("of a timer"); }))`;

  test.each([
    [
      "a method that it prints",
      `Function.prototype[Symbol.for("nodejs.util.inspect.custom")] = () => note("ran")`,
      `const controller = new AbortController();
      controller.abort();
      await fetch(url, { signal: controller.signal }).catch(error => console.error(error));`,
    ],
    [
      "the name of a class that it describes",
      `Object.defineProperty(AbortController, "name", { get: () => note("ran") })`,
      `await 0;
      try { Response.prototype.text.call(new AbortController()).catch(() => {}); } catch {}`,
    ],
  ])("do not run what is put on %s", async (_, text, body) => {
    const run = { stdout: ", main\n", stderr: expect.any(String) };
    expect(await analyze(besideHooks(text, body))).toEqual(unshared(run));
  });

  test.each([
    ["prints an object of the host", `await 0; if (Date.now() < 0) console.log(new AbortController());`, ""],
    ["hands out its timer", `box.timer = setTimeout(() => {});`, `const { timer } = box; ${evaluating("", "timer")}`],
  ])("may run it if one %s", async (_, body, meanwhile) => {
    const program = `
      const list = [], box = { timer: null };
      ${evaluating("", "list")};
      const thread = new Thread(async () => { ${body} });
      ${meanwhile};
      list.push(1); // shared
      await thread.asyncJoin();
      console.log(true);`;
    expect(await analyze(program)).toMatchObject({ missed: [], run: passed });
  });

  test("do not look into the reason of a promise that it has made", async () => {
    const program = `
      const list = [];
      const promise = ${evaluating("return Promise.resolve(true)", "list")};
      const thread = new Thread(() => (setTimeout(() => {}), promise));
      list.push(1); // shared
      console.log(await thread.asyncJoin());`;
    expect(await analyze(program)).toMatchObject({ missed: [], run: passed });
  });

  test.each([
    `root.BigInt.prototype.toJSON = () => true`,
    `Object.defineProperty(root.BigInt.prototype, "toJSON", { value: () => true })`,
  ])("leave open what compiled code patches: %s", async patch => {
    const program = `
      const root = ${evaluating("return globalThis")};
      ${patch};
      console.log(await new Thread(async () => JSON.stringify(await 1n)).asyncJoin());`;
    expect((await analyze(program)).run).toEqual(passed);
  });

  test.each([
    ["compiled code", `new Bun.ModuleGraph({ onError }).run(() => void ${failingTimer})`],
    ["the text", evaluating("new Bun.ModuleGraph({ onError }).run(start)", "onError", "start")],
  ])("give an error to the module graph of %s", async (_, run) => {
    const program = `
      ${evaluating("")};
      const start = () => void new Thread(async () => { throw new Error(await "of a timer"); });
      const onError = error => console.log(error.message === "of a timer");
      ${run};`;
    expect((await analyze(program)).run).toEqual(passed);
  });

  test("warn that a listener gets a copy of what nobody joins", async () => {
    const program = `
      ${evaluating(`process.on("uncaughtException", error => console.log(error.body.list[0]))`)};
      new Thread(async () => { throw Object.assign(new Error(), { body: { list: [await true] } }); });`;
    expect(await analyze(program)).toEqual(unshared({ stderr: warning(copied) }));
  });

  test.each([
    [`on("uncaughtException", () => process.exit(3))`, 3],
    [`once("uncaughtException", () => {})`, 1],
  ])("give their errors to %s before the process exits", async (listener, exitCode) => {
    const program = `
      ${evaluating(`process.${listener}`)};
      for (const _ of [0, 1]) ${failingTimer}.join();
      process.exit(0);`;
    const stderr = expect.stringMatching(/error: of a timer[^]*error: of a timer/);
    expect(await analyze(program)).toEqual(unshared({ stdout: "", stderr, exitCode }));
  });

  test("are not woken for a rejection that has been joined", async () => {
    const text = `process.on("unhandledRejection", (_, rejected) => console.log(rejected === promise))`;
    const program = `
      const promise = new Thread(async () => { throw new Error(await "a"); }).join();
      ${evaluating(text, "promise")};`;
    expect(await analyze(program)).toEqual(unshared({}));
  });

  test.each([
    ["errors", `new AggregateError([new Error("in" + "side")])`],
    ["a getter", `new (class extends Error { get message() { return "in" + "side"; } })()`],
    ["data", `{ list: [{ text: "in" + "side" }] }`],
  ])("print a failure with %s", async (_, failure) => {
    const program = `${evaluating("")}; new Thread(() => void setTimeout(() => { throw ${failure}; })).join();`;
    const stderr = expect.stringContaining("inside");
    expect(await analyze(program)).toEqual(unshared({ stdout: "", stderr, exitCode: 1 }));
  });

  test("report a rejection once to each listener", async () => {
    const text = `process.on("uncaughtException", (_, origin) => console.log(origin)).on("unhandledRejection", it => console.log(it))`;
    const program = `${evaluating(text)}; await new Thread(() => void Promise.reject("reason")).asyncJoin();`;
    expect(await analyze(program, "--compile-exec-argv=--unhandled-rejections=strict")).toEqual(
      unshared({ stdout: "unhandledRejection\nreason\n", stderr: expect.stringContaining("reason") }),
    );
  });

  test.each([
    ["is free", "asyncJoin", { stdout: "error\nclosed 1\n" }],
    ["is blocked", "join", { stdout: "closed 1\n", stderr: expect.stringContaining("error: of a timer") }],
  ])("end a Worker that %s", async (_, wait, run) => {
    const program = {
      "main.mjs": `
        const worker = new Worker("./worker.mjs");
        worker.onerror = () => console.log("error");
        worker.addEventListener("close", event => console.log("closed " + event.code));`,
      "worker.mjs": `${evaluating("")}; ${failingTimer}.${wait}();`,
    };
    expect(await analyze(program, "worker.mjs")).toEqual(unshared(run));
  });
});
