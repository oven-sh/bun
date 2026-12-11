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
    import path from "node:path";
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

  const programs: Record<string, Program> = {
    "through untracked code": through(untracked),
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
    const { untracked, run } = await analyze(program, "--compile-exec-argv=--unhandled-rejections=warn");
    expect(untracked).not.toBeEmpty();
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
