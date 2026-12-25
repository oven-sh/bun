// Ways from one thread to another. harness/sharing.ts says how the programs are checked.
import { expect } from "bun:test";
import { analyze, besideMain, inBothModes, nothingAdded, passed, type Program } from "./harness/sharing";
import { test } from "./supported";

inBothModes("it is found to be shared", flags => {
  // Each answers with `x`.
  const tracked = `
    ({ ...{ x } }).x
    (({ y, ...rest }) => rest.x)({ x, y: 0 })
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
    new (class extends (class { m() { return x; } }) { m() { return super.m(); } })().m()
    new (class extends (class { constructor(o) { return o; } }) {})(x)
    new (function (v) { this.v = v; })(x).v
    (F => (F.prototype.x = x, new F().x))(function () {})
    (r => (x instanceof { [Symbol.hasInstance](v) { r = v; } }, r))()
    (r => { { using _ = { x, [Symbol.dispose]() { r = this.x; } }; } return r; })()
    (r => { for (const _ of { [Symbol.iterator]: () => ({ next: () => ({}), return: () => (r = x) }) }) break; return r; })()
    (g => (g.next(), g.next(x).value))((function* () { yield yield; })())
    [...(function* () { yield yield* (function* () { return x; })(); })()][0]
    Function.prototype.call.call(function () { return this; }, x)
    Reflect.construct(function () {}, [], Object.assign(function () {}, { prototype: { x } })).x
    [...new Set().union(new Set([x]))][0]
    (r => (JSON.stringify([{ toJSON() { r = x; } }]), r))()
    (r => ("a".replace(/a/, () => void (r = x)), r))()
    (local => (local.value = x, local.value))(new ThreadLocal())
    new Lock().hold(() => x)
    new Thread(v => v, x).join()
    await new Lock().asyncHold(async () => x)
    await Promise.resolve(x).finally(() => {}).then(null).catch(() => {})
    (await (async function* () {})().return(Promise.resolve(x))).value
    await new Promise(resolve => setImmediate(resolve, x))`;
  // Each of these reads a name that untracked code may have added to a built-in. In one program they would hide the others.
  const pastBuiltIns = `
    (([, ...rest]) => rest[0])([0, x])
    (function () { return arguments[1]; })(0, x)
    (class extends (class { static x = x; }) { static m() { return super.x; } }).m()
    new (class extends Array { first() { return this[0]; } })(x, 0).slice().first()
    new (class extends Map { set(k, v) { this.last = v; } })([[0, x]]).last
    (() => { try { (() => { try { throw x; } finally {} })(); } catch (e) { return e; } })()
    (g => (g.next(), g.throw(x).value))((function* () { try { yield; } catch (e) { return e; } })())
    (g => (g.next(), g.return(x).value))((function* () { yield* [1]; })())
    (function (a, b) { return b; }).bind(null, undefined)(x)
    Object.create(null, Object.getOwnPropertyDescriptors({ get x() { return x; } })).x
    Object.fromEntries(Object.entries({ x })).x
    [[[x]]].flat(2).concat([]).toSorted().reduce(a => a)
    new Map(new Map([[x, 0]])).keys().next().value
    new AggregateError([new Error("", { cause: x })]).errors[0].cause
    "a".split({ [Symbol.split]: () => x })
    (view => (view.buffer.x = x, view.subarray(1).buffer.x))(new Uint8Array(2))
    (o => (Atomics.compareExchange(o, "v", null, x), Atomics.load(o, "v")))({ v: null })
    (await Promise.allSettled([(async () => { throw x; })()]))[0].reason
    await new Promise(() => { throw x; }).then(() => {}).catch(e => e)
    (await (async function* () { yield* [Promise.resolve(x)]; })().next()).value`;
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
    const boxes = [], writes = [];
    const checks = [${ways
      .trim()
      .split("\n")
      .map(
        (way, i) => `
      (x => async () => { const y = ${way};
        y.written = ${JSON.stringify(way.trim())}; // shared
        return x === y; })((x => (writes.push(() =>
        x.later = ${JSON.stringify(way.trim())}), x))({})), // shared
      async () => { const x = {}; boxes[${i}] = ${way};
        x.published = ${JSON.stringify(way.trim())}; // shared
        return true; },`,
      )
      .join("")}
    ];
    console.log(await new Thread(async () => {
      for (const check of checks) if (!(await check())) return String(check);
      return true;
    }).asyncJoin());
    for (const write of writes) write();`;

  test("through lookups that reach a built-in, to which nothing is added", async () => {
    const result = await analyze(through(pastBuiltIns), nothingAdded, ...flags);
    expect(result).toMatchObject({ missed: [], untracked: [], run: passed });
  });

  test("through the language and the built-ins", async () => {
    // The result of asyncHold() may be a function.
    const untracked = [" at main.mjs:235:58", " at main.mjs:236:9", ""].map(
      site => `aot: sharing: a thread may run untracked code${site}`,
    );
    expect(await analyze(through(tracked), ...flags)).toMatchObject({ missed: [], untracked, run: passed });
    const exact = await analyze(through(tracked), nothingAdded, ...flags);
    expect(exact).toMatchObject({ missed: [], untracked: [], run: passed });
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
    "through lookups that reach a built-in": through(pastBuiltIns),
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
    "the importer of a module that a thread begins": {
      "starts.mjs": `import { begun } from "./list.mjs"; new Thread(() => import("./waits.mjs")); while (!Atomics.load(begun, 0));`,
      "waits.mjs": `import { begun } from "./list.mjs"; Atomics.store(begun, 0, 1); await new Promise(resolve => setTimeout(resolve, 40));`,
      "list.mjs": `
        export const list = [], begun = new Int32Array(1);
        setTimeout(() =>
          list.push(1)); // shared`,
      "main.mjs": `
        import { list } from "./list.mjs"; import "./starts.mjs"; import "./waits.mjs";
        list.push(2); // shared
        console.log(true);`,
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
      await promise;
      console.log(log.length === 1);`,
    "such a reaction that a thread has added": `
      const log = [];
      const { promise, resolve } = Promise.withResolvers();
      const steps = (function* () {
        ${unknown("promise")}.then(() =>
          log.push(1)); // shared
      })();
      new Thread(() => void steps.next()).join();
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
    "a step of an async generator before the first thread, which asks for the next": `
      const { promise, resolve } = Promise.withResolvers();
      async function* later() { yield await promise; }
      const generator = later();
      const first = generator.next(); // shared
      new Thread(() => void (generator.next(), resolve(true))).join();
      console.log((await first).value);`,
    "a step of an untracked async generator before the first thread": `
      const { promise, resolve } = Promise.withResolvers();
      async function* later() { yield await promise; }
      const generator = ${unknown("later()")};
      const first = generator.next(); // shared
      new Thread(() => resolve(true)).join();
      console.log((await first).value);`,
    "a step of an untracked async generator before the first thread, which asks for the next": `
      const { promise, resolve } = Promise.withResolvers();
      async function* later() { yield await promise; }
      const generator = ${unknown("later()")};
      const first = generator.next(); // shared
      new Thread(() => void (generator.next(), resolve(true))).join();
      console.log((await first).value);`,
    "what a getter of `then` hands over during asyncJoin()": `
      let current, handed;
      const result = { get then() { handed = current; } };
      const finished = new Thread(() => result);
      finished.join();
      const thread = new Thread(() => { while (!handed); handed.push(1); });
      const list = [];
      current = list;
      finished.asyncJoin();
      list.push(2); // shared
      thread.join();
      console.log(list.length === 2);`,
    "what an untracked bound function hands to the Symbol.hasInstance of its target": `
      let found;
      class Target { static [Symbol.hasInstance](value) { found = value; } }
      const list = [];
      Function.prototype[Symbol.hasInstance].call(${unknown("Target.bind()")}, list);
      const thread = new Thread(() => void found.push(1));
      list.push(2); // shared
      thread.join();
      console.log(list.length === 2);`,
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
    const hidesThread = ["a thread that evaluated text starts", "a thread that is started under a computed name"];
    const asksForThreads = hidesThread.includes(name) ? ["--compile-exec-argv=--useJSThreads"] : [];
    expect(await analyze(programs[name], ...flags, ...asksForThreads)).toMatchObject({ missed: [], run: passed });
  });
});

test.concurrent.each([`reverse.call("")`, `concat.call(1n)[0]`, `map.call("a", (value, index, self) => self)[0]`])(
  "a list is shared through the wrapper that [].%s makes",
  async call => {
    const result = await analyze(`const list = [], wrapper = [].${call};
    wrapper[1] = list;
    const same = wrapper[1];
    const thread = new Thread(() => void (same[1] = 1)); // shared
    list[0] = 0; // shared
    thread.join();
    console.log(list.length === 2);`);
    expect(result).toMatchObject({ missed: [], run: passed });
  },
);

test.concurrent.each([
  ["RegExp", `const made = [].slice.call(source); made.length = list; same = made.length;`],
  ["ArrayBuffer", `const made = [].slice.call(source); made[0] = list; same = [0].flatMap(() => made)[0][0];`],
  ["Uint8Array", `[].map.call(source, value => value);`],
  ["Iterator", `Iterator[Symbol.species] = function () { return list; }; same = [].slice.call(source);`],
  [
    "Error",
    `const view = Object.assign(new Uint8Array(1), { list }); Error[Symbol.species] = function () { return view; };
    same = view.slice.call(Object.setPrototypeOf(new Uint8Array(1), Error.prototype)).list;`,
  ],
])("an array that inherits from %s.prototype has that species", async (name, body) => {
  const result = await analyze(`const list = []; let same;
    const source = Object.setPrototypeOf([{ valueOf() { same = list; } }], ${name}.prototype);
    ${body}
    const thread = new Thread(it => void (it[1] = 1), same); // shared
    list[0] = 0; // shared
    thread.join();
    console.log(list.length === 2);`);
  expect(result).toMatchObject({ missed: [], run: passed });
});

test.concurrent.each([
  // The engine makes the reason.
  `const { promise, resolve } = Promise.withResolvers(); resolve(promise); await promise.catch(carry);`,
  `const inner = Promise.resolve(); inner.constructor = 1; await Promise.resolve(inner).catch(carry);`,
  `await Promise.resolve(Object.create(Promise.prototype)).catch(carry);`,
  `await Promise.resolve(Promise.prototype).catch(carry);`,
  `carry((await Promise.allSettled([{ then: Promise.prototype.then }]))[0].reason);`,
  `await Promise.any([{ then: Promise.prototype.then }]).catch(error => carry(error.errors[0]));`,
  `await Promise.resolve(new Thread(() => Thread.restrict({})).join()).catch(carry);`,
  `carry((await Promise.allSettled([new Thread(() => Thread.restrict({})).join()]))[0].reason);`,
  // A promise that is no thenable is the value.
  `carry(await Object.setPrototypeOf(Promise.resolve(), null));`,
  `const inner = Promise.resolve(); inner.then = undefined; await (async () => inner)().then(carry);`,
  `const inner = Promise.resolve(); inner["THEN".toLowerCase()] = 1; await (async () => inner)().then(carry);`,
])("what a promise is settled with can carry an object: %s", async body => {
  const result = await analyze(`const list = []; let same;
    const carry = it => {
      Object.defineProperty(it, "carried", { value: list });
      same = Object.getOwnPropertyDescriptor(it, "carried").value;
    };
    ${body}
    const thread = new Thread(it => void (it[1] = 1), same); // shared
    list[0] = 0; // shared
    thread.join();
    console.log(list.length === 2);`);
  expect(result).toMatchObject({ missed: [], run: passed });
});

test.concurrent.each([
  `const gate = Promise.resolve(1); // either`,
  `const gate = new Thread(() => 1).asyncJoin(); // either`,
  `const { promise: gate, resolve } = Promise.withResolvers(); resolve(); // either`,
])("a promise whose resolution cannot fail shares no error: %s", async head => {
  const result = await analyze(besideMain(head, `await gate; return true; // either`));
  expect(result).toEqual({ missed: [], needless: [], untracked: [], run: passed });
});

test.concurrent.each([
  `Object.getOwnPropertyDescriptor(unmapped(), "callee").get`,
  `Object.getOwnPropertyDescriptors(unmapped()).callee.set`,
  `Object.create(unmapped()).__lookupGetter__("callee")`,
  `Object.getOwnPropertyDescriptor(new CustomEvent("a"), "isTrusted").get`,
  `Object.getOwnPropertyDescriptors(new CloseEvent("a")).isTrusted.get`,
])("a list is shared through a private field of %s", async accessor => {
  const result = await analyze(`const list = []; let read;
    function unmapped() { return arguments; }
    class Stamp extends class { constructor(it) { return it; } } { #held = list; static { read = it => it.#held; } }
    new Stamp(${accessor});
    const thread = new Thread(it => void (it[1] = 1), read(${accessor})); // shared
    list[0] = 0; // shared
    thread.join();
    console.log(list.length === 2);`);
  expect(result).toMatchObject({ missed: [], run: passed });
});

test.concurrent("a listener for rejections gets a promise whose resolution has failed", async () => {
  const result = await analyze(`const list = [];
    const heard = Promise.withResolvers();
    process.on("unhandledRejection", (_, promise) => { promise.carried = list; heard.resolve(); });
    const failed = Promise.resolve(new Thread(() => Thread.restrict({})).join());
    await heard.promise;
    const same = Object.getOwnPropertyDescriptor(failed, "carried").value;
    const thread = new Thread(it => void (it[1] = 1), same); // shared
    list[0] = 0; // shared
    thread.join();
    console.log(list.length === 2);`);
  expect(result).toMatchObject({ missed: [], run: passed });
});

test.concurrent("a listener for rejections runs on the thread where a resolution has failed", async () => {
  const result = await analyze(`const list = [];
    const restricted = Thread.restrict({});
    process.on("unhandledRejection", () => { list[1] = 1; }); // shared
    const thread = new Thread(() => { Promise.resolve(restricted); });
    list[0] = 0; // shared
    thread.join();
    console.log(list.length === 2);`);
  expect(result).toMatchObject({ missed: [], run: passed });
});
