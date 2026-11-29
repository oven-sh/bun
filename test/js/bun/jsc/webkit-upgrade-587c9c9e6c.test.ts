import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, tempDir } from "harness";

// Coverage for the WebKit 587c9c9e6c sync. Five cases pin a difference between the old and the new JavaScriptCore: the
// order of a store under a computed key to undefined or null, the order of a relational comparison with a symbol, the
// body function that the calls of a generator share, the size of an object whose class has accessors, and the one pool
// of threads that helps the collector and compiles. The others pin what had to stay the same in code that the sync
// rewrote: the state of each call of a generator, a program given with -e that starts no helper thread, typeof tests,
// loose equality with booleans, relational comparisons of strings and objects, reads under a key from strings, reads
// under a constant symbol, for-of, stores into holes, positions behind every kind of line terminator, buffers with many
// views, and text with invalid UTF-8.

// What depends on the compiler runs in two children: one with the interpreter alone, one in which every tier of
// JavaScript compiles after a few calls, on the thread that asks.
const tiers = {
  interpreter: { BUN_JSC_useJIT: "0" },
  compilers: {
    BUN_JSC_useConcurrentJIT: "0",
    BUN_JSC_thresholdForJITAfterWarmUp: "10",
    BUN_JSC_thresholdForJITSoon: "10",
    BUN_JSC_thresholdForOptimizeAfterWarmUp: "50",
    BUN_JSC_thresholdForOptimizeSoon: "50",
    BUN_JSC_thresholdForFTLOptimizeAfterWarmUp: "300",
    BUN_JSC_thresholdForFTLOptimizeSoon: "300",
  },
};

async function runBody(body: string, env: Record<string, string>) {
  // new Function(): the body is sloppy code unless it says "use strict". It has no require of its own.
  const source = `console.log(JSON.stringify(new Function("require", ${JSON.stringify(body)})(require)));`;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", source],
    env: { ...bunEnv, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { result: stdout.trim() ? JSON.parse(stdout) : undefined, stderr, exitCode };
}

// `fewerTiers` turns off the tiers that the change under test did not touch: a debug build takes long to compile.
async function inEachTier(body: string, fewerTiers: Record<string, string> = {}) {
  const [interpreter, compilers] = await Promise.all([
    runBody(body, tiers.interpreter),
    runBody(body, { ...tiers.compilers, ...fewerTiers }),
  ]);
  return { interpreter, compilers };
}

function inBothTiers(result: unknown) {
  const run = { result, stderr: "", exitCode: 0 };
  return { interpreter: run, compilers: run };
}

describe.concurrent("WebKit 587c9c9e6c upgrade", () => {
  // PutValue asks whether the base is an object before it converts the key. The slow paths of put_by_val converted the
  // key first (b516585947), so the key's toString() ran, and its error won, before the TypeError.
  test("a store under a computed key to undefined or null throws before it converts the key", async () => {
    const body = `
      // Nothing here reads a stack trace, and a debug build takes long to make one.
      Error.stackTraceLimit = 0;
      const forms = {
        "store": (base, key) => { base[key] = 1; },
        "array pattern": (base, key) => { [base[key]] = [1]; },
        "object pattern": (base, key) => { ({ a: base[key] } = { a: 1 }); },
        "for of": (base, key) => { for (base[key] of [1]); },
        "for in": (base, key) => { for (base[key] in { a: 1 }); },
        // These asked for an object first before the sync too.
        "read": (base, key) => base[key],
        "compound": (base, key) => { base[key] += 1; },
        "update": (base, key) => { base[key]++; },
        "delete": (base, key) => delete base[key],
      };
      const out = {};
      for (const [name, run] of Object.entries(forms)) {
        const seen = new Set();
        for (let round = 0; round < 30; round++) {
          for (const base of [null, undefined]) {
            const log = [];
            const convertible = { toString() { log.push("key converted"); return "k"; } };
            const throwing = { [Symbol.toPrimitive]() { throw new RangeError("from the key"); } };
            for (const key of [convertible, throwing, "plain"]) {
              try { run(base, key); log.push("no error"); } catch (error) { log.push(error.name); }
            }
            seen.add(log.join());
          }
        }
        out[name] = [...seen];
      }
      // An object still gets its key converted once, and a primitive that is not undefined or null takes the store.
      const log = [];
      const key = { toString() { log.push("key converted"); return "k"; } };
      const object = {};
      object[key] = 1;
      (5)[key] = 2;
      "text"[key] = 3;
      return { out, object, log };
    `;
    const refused = ["TypeError,TypeError,TypeError"];
    expect(await inEachTier(body)).toEqual(
      inBothTiers({
        out: {
          "store": refused,
          "array pattern": refused,
          "object pattern": refused,
          "for of": refused,
          "for in": refused,
          "read": refused,
          "compound": refused,
          "update": refused,
          "delete": refused,
        },
        object: { k: 1 },
        log: ["key converted", "key converted", "key converted"],
      }),
    );
  });

  // IsLessThan converts both operands to primitives, then to numbers. jsLess() and jsLessEq() converted the left one
  // all the way first (6636f43d9c), so a symbol on the left threw before the right operand was converted.
  test("a relational comparison converts both operands before it refuses a symbol", async () => {
    const body = `
      Error.stackTraceLimit = 0;
      const operators = { "<": (a, b) => a < b, "<=": (a, b) => a <= b, ">": (a, b) => a > b, ">=": (a, b) => a >= b };
      const out = {};
      for (const [name, compare] of Object.entries(operators)) {
        const seen = new Set();
        for (let round = 0; round < 100; round++) {
          const log = [];
          const object = { valueOf() { log.push("valueOf"); return 1; } };
          const throwing = { [Symbol.toPrimitive]() { throw new RangeError("from the operand"); } };
          const becomesSymbol = { [Symbol.toPrimitive]() { log.push("toPrimitive"); return Symbol(); } };
          for (const [left, right] of [[Symbol(), object], [object, Symbol()], [Symbol(), throwing], [becomesSymbol, object]]) {
            try { compare(left, right); log.push("no error"); } catch (error) { log.push(error.name); }
          }
          seen.add(log.join());
        }
        out[name] = [...seen];
      }
      return out;
    `;
    const order = ["valueOf,TypeError,valueOf,TypeError,RangeError,toPrimitive,valueOf,TypeError"];
    expect(await inEachTier(body)).toEqual(inBothTiers({ "<": order, "<=": order, ">": order, ">=": order }));
  });

  // A call of a generator or async function made a new function for its body each time. The wrapper keeps one now, where
  // it has no environment of its own (22542a3def). The interpreter always asks the wrapper; a compiler may still make one.
  test("the calls of a generator share one body function", async () => {
    const counted = await runBody(
      `
        const { heapStats, fullGC } = require("bun:jsc");
        function* counter() { let n = 0; while (true) yield n++; }
        async function later() { await null; return 1; }
        const count = () => { fullGC(); return heapStats().objectTypeCounts.Function ?? 0; };
        const before = count();
        const live = [];
        for (let i = 0; i < 500; i++) {
          const made = counter();
          made.next();
          live.push(made, later());
        }
        const functions = count() - before;
        return { sharesBodies: functions < 100, live: live.length };
      `,
      tiers.interpreter,
    );
    expect(counted).toEqual({ result: { sharesBodies: true, live: 1000 }, stderr: "", exitCode: 0 });
  });

  // One body function for many calls, and still each call has its own locals, receiver, arguments and place in the body.
  test("each call of a generator or an async function keeps its own state", async () => {
    const body = `
      function* counter() { let n = 0; while (true) yield n++; }
      function* withParameter(start) { while (true) yield start++; }
      function* reads() { yield this.name; yield arguments.length; yield new.target === undefined; }
      const holder = { name: "holder", *method() { yield this.name; yield* super.toString.call(this) === "[object Object]" ? ["super"] : []; } };
      class Base { *names() { yield "base"; } }
      class Derived extends Base { *names() { yield* super.names(); yield "derived"; } }
      const arrow = async value => { await null; return value * 2; };
      async function sum(list) { let total = 0; for (const item of list) total += await item; return total; }
      async function* pairs(n) { for (let i = 0; i < n; i++) yield [i, await i]; }
      const out = { interleaved: [], parameters: [], receivers: [], methods: [], inherited: [] };
      for (let round = 0; round < 30; round++) {
        const a = counter(), b = counter();
        a.next(); a.next();
        out.interleaved = [a.next().value, b.next().value, a.next().value, b.next().value];
        const c = withParameter(10), d = withParameter(20);
        out.parameters = [c.next().value, d.next().value, c.next().value, d.next().value];
        const first = reads.call({ name: "first" }, 1, 2), second = reads.call({ name: "second" });
        out.receivers = [first.next().value, second.next().value, first.next().value, second.next().value, first.next().value];
        out.methods = [...holder.method()];
        out.inherited = [...new Derived().names()];
      }
      return (async () => {
        const doubled = await Promise.all(Array.from({ length: 50 }, (_, i) => arrow(i)));
        const sums = await Promise.all([sum([1, 2, 3]), sum([Promise.resolve(10), 20]), sum([])]);
        const collected = [];
        for await (const pair of pairs(3)) collected.push(pair);
        // A body function is not what a stack trace names.
        async function thrower() { await null; throw new Error("from the body"); }
        const stack = await thrower().catch(error => error.stack.split("\\n").slice(0, 2).map(line => line.trim().replace(/\\(.*$/, "").trim()));
        return { ...out, doubled: doubled.slice(0, 5).join() + "," + doubled.at(-1), sums, collected, stack };
      })();
    `;
    // The value of the body is a promise here: the child awaits it.
    const source = `(async () => console.log(JSON.stringify(await new Function(${JSON.stringify(body)})())))();`;
    const inTier = async (env: Record<string, string>) => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", source],
        env: { ...bunEnv, ...env },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { result: stdout.trim() ? JSON.parse(stdout) : undefined, stderr, exitCode };
    };
    // The DFG decides whether a call takes the function that the wrapper keeps, and the FTL compiles what the DFG decided.
    const [interpreter, compilers] = await Promise.all([
      inTier(tiers.interpreter),
      inTier({ ...tiers.compilers, BUN_JSC_useFTLJIT: "0" }),
    ]);
    expect({ interpreter, compilers }).toEqual(
      inBothTiers({
        interleaved: [2, 0, 3, 1],
        parameters: [10, 20, 11, 21],
        receivers: ["first", "second", 2, 0, true],
        methods: ["holder", "super"],
        inherited: ["base", "derived"],
        doubled: "0,2,4,6,8,98",
        sums: [6, 30, 0],
        collected: [
          [0, 0],
          [1, 1],
          [2, 2],
        ],
        stack: ["Error: from the body", "at thrower"],
      }),
    );
  });

  // The inline capacity of the objects that a constructor makes counted every property of its prototype that is no
  // function, accessors too, though a store through an instance never shadows an accessor (0e47ccdf2c).
  test("accessors on a prototype take no room in the instances", async () => {
    const body = `
      const { estimateShallowMemoryUsageOf } = require("bun:jsc");
      class Plain { constructor(a, b) { this.a = a; this.b = b; } }
      class WithAccessors {
        constructor(a, b) { this.a = a; this.b = b; }
        get p() { return 1; } get q() { return 2; } get r() { return 3; } get s() { return 4; }
        get t() { return 5; } get u() { return 6; } set v(value) { this.a = value; } get w() { return 8; }
      }
      // A plain value on the prototype is still counted: an instance that stores under its name shadows it.
      function WithDefaults(a, b) { this.a = a; this.b = b; }
      for (const name of ["p", "q", "r", "s", "t", "u", "v", "w"]) WithDefaults.prototype[name] = 0;
      const sizeOfInstance = Class => {
        let instance;
        for (let i = 0; i < 300; i++) instance = new Class(1, 2);
        return estimateShallowMemoryUsageOf(instance);
      };
      const plain = sizeOfInstance(Plain), withAccessors = sizeOfInstance(WithAccessors), withDefaults = sizeOfInstance(WithDefaults);
      const instance = new WithAccessors(1, 2);
      instance.v = 7;
      let refused = "stored";
      try { (function () { "use strict"; instance.p = 9; })(); } catch (error) { refused = error.name; }
      return {
        accessorsTakeNoRoom: withAccessors === plain,
        defaultsTakeRoom: withDefaults > plain,
        keys: Object.keys(instance),
        values: [instance.a, instance.p, instance.w],
        refused,
      };
    `;
    expect(await inEachTier(body)).toEqual(
      inBothTiers({
        accessorsTakeNoRoom: true,
        defaultsTakeRoom: true,
        keys: ["a", "b"],
        values: [7, 1, 8],
        refused: "TypeError",
      }),
    );
  });

  // The marking helpers of the collector, the JIT compilers and the WebAssembly compilers had threads of their own in
  // Bun. Upstream removed those (6a719e0b40): all three run on one pool of threads. The names of the threads say so.
  // The work is done in the main thread and in workers, and the process ends when it is done.
  test("collections and compiles beside workers run on one pool of helper threads", async () => {
    const source = `
      const { Worker, isMainThread, parentPort } = require("node:worker_threads");
      const { readdirSync, readFileSync } = require("node:fs");
      function work(rounds) {
        let kept = [];
        let sum = 0;
        for (let round = 0; round < rounds; round++) {
          const made = [];
          for (let i = 0; i < 2000; i++) made.push({ i, text: "t" + i, list: [i, i + 0.5] });
          kept = made.filter(item => item.i % 64 === 0);
          for (const item of made) sum += item.list[1] - item.i;
          Bun.gc(round % 2 === 0);
        }
        const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 7, 1, 96, 2, 127, 127, 1, 127, 3, 2, 1, 0, 7, 7, 1, 3, 97, 100, 100, 0, 0, 10, 9, 1, 7, 0, 32, 0, 32, 1, 106, 11]);
        const add = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports.add;
        for (let i = 0; i < 20000; i++) sum += add(i, 1) - i - 1;
        return sum + kept.length;
      }
      function threadNames() {
        const names = new Set();
        for (const id of readdirSync("/proc/self/task")) {
          try { names.add(readFileSync("/proc/self/task/" + id + "/comm", "utf8").trim()); } catch {}
        }
        return names;
      }
      if (isMainThread) {
        const workers = [0, 1].map(() => new Worker(__filename));
        const answers = workers.map(worker => new Promise((resolve, reject) => { worker.once("message", resolve); worker.once("error", reject); }));
        const own = work(4);
        Promise.all(answers).then(async all => {
          const names = ${isLinux} ? threadNames() : new Set();
          await Promise.all(workers.map(worker => worker.terminate()));
          console.log(JSON.stringify({ answers: [own, ...all], pool: names.has("HelperThread"), ownThreads: names.has("HeapHelper") || names.has("JITWorker") }));
        });
      } else {
        parentPort.postMessage(work(4));
      }
    `;
    using dir = tempDir("webkit-upgrade-helper-threads", { "main.cjs": source });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.cjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const answer = 4 * 2000 * 0.5 + 32;
    expect({ stdout: stdout.trim(), stderr: stderr.trim() }).toEqual({
      stdout: JSON.stringify({ answers: [answer, answer, answer], pool: isLinux, ownThreads: false }),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  // `bun -e` compiles on the thread that runs the code and marks with the collector alone (JSCInitialize), so that a
  // short program starts no thread for either. With the pool that is still so: nothing asks it for a thread.
  test.skipIf(!isLinux)("a program given with -e starts no helper thread", async () => {
    const source = `
      const { readdirSync, readFileSync } = require("node:fs");
      const twice = i => i * 2 + (i % 3);
      let sum = 0;
      for (let i = 0; i < 300000; i++) sum += twice(i);
      const kept = [];
      for (let i = 0; i < 20000; i++) kept.push({ i });
      Bun.gc(true);
      const names = new Set();
      for (const id of readdirSync("/proc/self/task")) {
        try { names.add(readFileSync("/proc/self/task/" + id + "/comm", "utf8").trim()); } catch {}
      }
      console.log(JSON.stringify({ sum, kept: kept.length, helpers: [...names].filter(name => /Helper|JIT/.test(name)) }));
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", source], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr: stderr.trim() }).toEqual({
      stdout: JSON.stringify({ sum: 90000000000, kept: 20000, helpers: [] }),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  // LLInt and Baseline answer typeof x === "object" and typeof x === "function" without a call now, from the type and
  // two flags of the cell (04ab78ad6a). The answers are those of typeof for every kind of value that Bun has.
  test("typeof tests of objects and functions answer as typeof does", async () => {
    const body = `
      const vm = require("node:vm");
      const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 7, 1, 96, 2, 127, 127, 1, 127, 3, 2, 1, 0, 7, 7, 1, 3, 97, 100, 100, 0, 0, 10, 9, 1, 7, 0, 32, 0, 32, 1, 106, 11]);
      const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes));
      const revoked = Proxy.revocable(function () {}, {});
      revoked.revoke();
      class Class { static #p() {} static get p() { return Class.#p; } method() {} }
      const values = {
        "undefined": undefined, "null": null, "true": true, "zero": 0, "double": 1.5, "string": "a", "symbol": Symbol(), "bigint": 1n,
        "object": {}, "null prototype": Object.create(null), "array": [], "regexp": /a/, "date": new Date(0), "map": new Map(), "promise": Promise.resolve(),
        "typed array": new Uint8Array(1), "array buffer": new ArrayBuffer(1), "error": new Error("e"), "arguments": (function () { return arguments; })(),
        "proxy of object": new Proxy({}, {}), "proxy of function": new Proxy(function () {}, {}), "proxy of class": new Proxy(Class, {}), "revoked proxy of function": revoked.proxy,
        "function": function () {}, "arrow": () => {}, "async": async () => {}, "generator": function* () {}, "class": Class, "method": Class.prototype.method, "private method": Class.p,
        "bound": function () {}.bind(null), "bound native": Math.max.bind(null), "native": Math.max, "built-in written in JavaScript": Array.prototype.map, "constructor": Map,
        "function with a property": Object.assign(function () {}, { property: 1 }), "function without a prototype": Object.setPrototypeOf(function () {}, null),
        "getter": Object.getOwnPropertyDescriptor(Map.prototype, "size").get, "Function.prototype": Function.prototype,
        "function of another realm": vm.runInNewContext("(function () {})"), "object of another realm": vm.runInNewContext("({})"), "class of another realm": vm.runInNewContext("Map"),
        "WebAssembly function": instance.exports.add, "WebAssembly instance": instance, "WebAssembly.Module": WebAssembly.Module,
        "globalThis": globalThis, "Bun": Bun, "process": process, "console": console, "require": require,
        "Bun.file": Bun.file, "Bun.serve": Bun.serve, "Bun.file()": Bun.file("nothing"), "Buffer": Buffer, "a Buffer": Buffer.alloc(1),
        "fetch": fetch, "Response": Response, "a Response": new Response(""), "Headers": Headers, "URL": URL, "a URL": new URL("http://a/"),
        "setTimeout": setTimeout, "queueMicrotask": queueMicrotask, "structuredClone": structuredClone, "console.log": console.log, "process.nextTick": process.nextTick,
        "TextEncoder": TextEncoder, "a TextEncoder": new TextEncoder(), "crypto": crypto, "crypto.randomUUID": crypto.randomUUID, "performance.now": performance.now,
        "EventEmitter": require("node:events"), "an EventEmitter": new (require("node:events"))(), "fs.readFileSync": require("node:fs").readFileSync,
        "AbortSignal": AbortSignal, "an AbortSignal": AbortSignal.abort(), "Bun.CryptoHasher": Bun.CryptoHasher, "a Bun.CryptoHasher": new Bun.CryptoHasher("sha1"),
      };
      function isObject(v) { return typeof v === "object"; }
      function isFunction(v) { return typeof v === "function"; }
      function isNotObject(v) { return typeof v !== "object"; }
      function isNotFunction(v) { return typeof v != "function"; }
      function branches(v) { if (typeof v === "function") return "function"; if (typeof v === "object") return "object"; return "other"; }
      // typeof of a value that is only read here does not become one of the two tests.
      function named(v) { const name = typeof v; return name; }
      const wrong = [];
      const kinds = {};
      for (let round = 0; round < 20; round++) {
        for (const [name, value] of Object.entries(values)) {
          const kind = named(value);
          kinds[name] = kind;
          const answers = [isObject(value), isFunction(value), !isNotObject(value), !isNotFunction(value), branches(value)];
          const expected = [kind === "object", kind === "function", kind === "object", kind === "function", kind === "function" || kind === "object" ? kind : "other"];
          if (answers.join() !== expected.join()) wrong.push([round, name, kind, answers.join()]);
        }
      }
      const ofKind = kind => Object.keys(kinds).filter(name => kinds[name] === kind).length;
      return { wrong: wrong.slice(0, 5), functions: ofKind("function"), objects: ofKind("object"), others: ofKind("undefined") + ofKind("boolean") + ofKind("number") + ofKind("string") + ofKind("symbol") + ofKind("bigint") };
    `;
    expect(await inEachTier(body, { BUN_JSC_useDFGJIT: "0" })).toEqual(
      inBothTiers({ wrong: [], functions: 43, objects: 28, others: 7 }),
    );
  });

  // == and != with a boolean are answered in LLInt and Baseline without a call when the other side is a boolean too, and
  // with a literal true or false inline (6636f43d9c).
  test("loose equality with a boolean", async () => {
    const body = `
      const calls = [];
      const counted = { valueOf() { calls.push("valueOf"); return 0; } };
      const values = {
        "true": true, "false": false, "0": 0, "-0": -0, "1": 1, "2": 2, "NaN": NaN, "''": "", "'0'": "0", "'1'": "1", "'true'": "true", "'false'": "false",
        "null": null, "undefined": undefined, "0n": 0n, "1n": 1n, "[]": [], "[0]": [0], "[1]": [1], "[[]]": [[]], "{}": {},
        "new Boolean(false)": new Boolean(false), "new Boolean(true)": new Boolean(true), "symbol": Symbol(), "counted": counted,
      };
      function equalsFalse(v) { return v == false; }
      function equalsTrue(v) { return v == true; }
      function falseEquals(v) { return false == v; }
      function notEqualsTrue(v) { return v != true; }
      function both(a, b) { return a == b; }
      function jump(v) { if (v == false) return "false"; if (v != true) return "neither"; return "true"; }
      const out = {};
      for (let round = 0; round < 30; round++) {
        for (const [name, value] of Object.entries(values)) {
          out[name] = [equalsFalse(value), equalsTrue(value), falseEquals(value), notEqualsTrue(value), both(value, true), both(false, value), jump(value)].join();
        }
      }
      // Each comparison converts the object once.
      calls.length = 0;
      equalsFalse(counted); both(true, counted);
      return { out, calls };
    `;
    const isFalse = "true,false,true,true,false,true,false";
    const isTrue = "false,true,false,false,true,false,true";
    const neither = "false,false,false,true,false,false,neither";
    expect(await inEachTier(body)).toEqual(
      inBothTiers({
        out: {
          "true": isTrue,
          "false": isFalse,
          "0": isFalse,
          "-0": isFalse,
          "1": isTrue,
          "2": neither,
          "NaN": neither,
          "''": isFalse,
          "'0'": isFalse,
          "'1'": isTrue,
          "'true'": neither,
          "'false'": neither,
          "null": neither,
          "undefined": neither,
          "0n": isFalse,
          "1n": isTrue,
          "[]": isFalse,
          "[0]": isFalse,
          "[1]": isTrue,
          "[[]]": isFalse,
          "{}": neither,
          "new Boolean(false)": isFalse,
          "new Boolean(true)": isTrue,
          "symbol": neither,
          "counted": isFalse,
        },
        calls: ["valueOf", "valueOf"],
      }),
    );
  });

  // jsLess() and jsLessEq() answer for two objects from the text of Object.prototype.toString() without a call where
  // no program can see the conversion, and for one string compared with itself at once (6636f43d9c).
  test("relational comparisons of strings and of objects", async () => {
    const body = `
      function less(a, b) { return a < b; }
      function lessOrEqual(a, b) { return a <= b; }
      function greater(a, b) { return a > b; }
      function greaterOrEqual(a, b) { return a >= b; }
      const all = (a, b) => [less(a, b), lessOrEqual(a, b), greater(a, b), greaterOrEqual(a, b)].map(Number).join("");
      const text = "same text";
      const tagged = tag => ({ [Symbol.toStringTag]: tag });
      const out = {};
      for (let round = 0; round < 90; round++) {
        out.sameString = all(text, text);
        out.strings = all("apple", "banana");
        out.numericStrings = all("10", "9");
        out.stringAndNumber = all("10", 9);
        out.plainObjects = all({}, {});
        out.sameObject = (object => all(object, object))({});
        out.tagged = all(tagged("A"), tagged("B"));
        out.arrays = all([10], [9]);
        out.arrayAndObject = all([], {});
        out.dates = all(new Date(1), new Date(2));
        out.withValueOf = all({ valueOf: () => 1 }, { valueOf: () => 2 });
        out.withToString = all({ toString: () => "b" }, { toString: () => "a" });
        out.nullPrototype = (() => { try { return all(Object.create(null), {}); } catch (error) { return error.name; } })();
        out.undefinedAndObject = all(undefined, {});
        out.nullAndZero = all(null, 0);
        out.bigintAndString = all(1n, "2");
        out.functionAndObject = all(function () {}, {});
        out.regexps = all(/a/, /b/);
      }
      // A conversion that a program put on the prototype is called.
      const calls = [];
      const original = Object.prototype.toString;
      Object.prototype.toString = function () { calls.push("toString"); return "x"; };
      out.replacedToString = all({}, {});
      Object.prototype.toString = original;
      Object.prototype.valueOf = function () { calls.push("valueOf"); return 3; };
      out.replacedValueOf = all({}, { valueOf: () => 4 });
      return { out, calls: calls.length };
    `;
    expect(await inEachTier(body)).toEqual(
      inBothTiers({
        out: {
          sameString: "0101",
          strings: "1100",
          numericStrings: "1100",
          stringAndNumber: "0011",
          plainObjects: "0101",
          sameObject: "0101",
          tagged: "1100",
          arrays: "1100",
          arrayAndObject: "1100",
          dates: "1100",
          withValueOf: "1100",
          withToString: "0011",
          nullPrototype: "TypeError",
          undefinedAndObject: "0000",
          nullAndZero: "0101",
          bigintAndString: "1100",
          functionAndObject: "0011",
          regexps: "1100",
          replacedToString: "0101",
          replacedValueOf: "1100",
        },
        // Four comparisons of two objects with the replaced toString(), then four that ask the replaced valueOf() once each.
        calls: 12,
      }),
    );
  });

  // A read under a key at a place that has seen many shapes asks the megamorphic cache for a string base too (cc60cb66df).
  // A cache that answers for String.prototype has to hear of a change to it.
  test("reads under a key from strings at a place that has seen many shapes", async () => {
    const body = `
      function get(base, key) { return base[key]; }
      const shapes = [[1], new Set(), new Map(), { a: 1 }, { b: 1 }, { c: 1 }, { d: 1 }, { e: 1 }, { f: 1 }, { g: 1 }];
      const keys = ["length", "at", "missing", Symbol.iterator, "a", 0];
      for (let round = 0; round < 100; round++) for (const shape of shapes) for (const key of keys) get(shape, key);
      const rope = "ro" + String(Date.now()).slice(0, 0) + "pe";
      const out = {};
      for (let round = 0; round < 80; round++) {
        out.length = [get("abc", "length"), get("", "length"), get(rope, "length"), get("\\u4e2d\\u6587", "length")];
        out.index = [get("abc", 1), get("abc", "1"), get("abc", 5), get("abc", "-1"), get("abc", -1), get("abc", 1.5), get(rope, 3)];
        out.methods = [get("abc", "at") === String.prototype.at, get("abc", Symbol.iterator) === String.prototype[Symbol.iterator], get("abc", "toString") === String.prototype.toString];
        out.missing = [get("abc", "missing"), get("abc", Symbol.for("missing"))];
        out.object = (object => { object.own = "own"; return [get(object, "own"), get(object, "length"), get(object, 0)]; })(new String("abc"));
      }
      const changes = [get("abc", "added")];
      String.prototype.added = 7;
      changes.push(get("abc", "added"), get(rope, "added"));
      Object.defineProperty(String.prototype, "added", { get() { return this.length; }, configurable: true });
      changes.push(get("abc", "added"), get("abcde", "added"));
      delete String.prototype.added;
      changes.push(get("abc", "added"));
      Object.prototype.added = "from Object.prototype";
      changes.push(get("abc", "added"));
      delete Object.prototype.added;
      return { out, changes };
    `;
    expect(await inEachTier(body)).toEqual(
      inBothTiers({
        out: {
          length: [3, 0, 4, 2],
          index: ["b", "b", null, null, null, null, "e"],
          methods: [true, true, true],
          missing: [null, null],
          object: ["own", 3, "a"],
        },
        changes: [null, 7, 7, 3, 5, null, "from Object.prototype"],
      }),
    );
  });

  // The DFG turns a read under a symbol that is a constant into a read of a named property (a1e517f227).
  test("a read under a symbol that is a constant", async () => {
    const body = `
      const own = Symbol("own");
      function iteratorOf(value) { return value[Symbol.iterator]; }
      function tagOf(value) { return value[Symbol.toStringTag]; }
      function ownOf(value) { return value[own]; }
      const calls = [];
      const withGetter = { get [own]() { calls.push("getter"); return "from the getter"; } };
      const proxy = new Proxy({}, { get(target, key) { calls.push(typeof key); return "from the trap"; } });
      const inherited = Object.create({ [own]: "inherited" });
      const out = {};
      for (let round = 0; round < 120; round++) {
        calls.length = 0;
        out.iterators = [iteratorOf([]) === Array.prototype[Symbol.iterator], iteratorOf(new Map()) === Map.prototype.entries, iteratorOf("s") === String.prototype[Symbol.iterator], iteratorOf({}), iteratorOf(5)];
        out.tags = [tagOf(new Map()), tagOf(Promise.resolve()), tagOf({}), tagOf(new Uint8Array(1)), tagOf(globalThis.Math)];
        out.own = [ownOf({ [own]: 1 }), ownOf(inherited), ownOf(withGetter), ownOf(proxy), ownOf({}), ownOf("text"), ownOf(Object.freeze({ [own]: 2 }))];
        out.calls = calls.join();
      }
      let refused = "no error";
      try { ownOf(null); } catch (error) { refused = error.name; }
      return { out, refused };
    `;
    expect(await inEachTier(body)).toEqual(
      inBothTiers({
        out: {
          iterators: [true, true, true, null, null],
          tags: ["Map", "Promise", null, "Uint8Array", "Math"],
          own: [1, "inherited", "from the getter", "from the trap", null, null, 2],
          calls: "getter,symbol",
        },
        refused: "TypeError",
      }),
    );
  });

  // The DFG tests `done` in each arm of iterator_next: the fast arm for arrays, and the generic arm (14a359a9cd). A value
  // that is not a boolean decides by its truth, and a result that is no object is refused.
  test("for-of over arrays, collections and iterators that are written by hand", async () => {
    const body = `
      function total(iterable) { let sum = 0; for (const value of iterable) sum += value; return sum; }
      function firstOver(iterable, limit) { for (const value of iterable) if (value > limit) return value; return -1; }
      const byHand = (dones, log) => ({
        [Symbol.iterator]() {
          let index = 0;
          return {
            next() { const done = dones[index]; return { done, value: index++ }; },
            return() { log.push("return"); return {}; },
          };
        },
      });
      Error.stackTraceLimit = 0;
      const out = {};
      for (let round = 0; round < 25; round++) {
        const log = [];
        out.arrays = [total([1, 2, 3]), total([1.5, 2.5]), total([]), total(Array.from([1, , 3], value => value ?? 0)), total(new Uint8Array([250, 10]))];
        out.collections = [total(new Set([1, 2, 2, 3])), total(new Map([[1, "a"], [2, "b"]]).keys()), total("123".split("").map(Number)), total((function* () { yield 4; yield 5; })())];
        // Every value of done that is not a boolean.
        out.dones = [
          total(byHand([false, 0, "", null, undefined, NaN, true], log)),
          total(byHand([0, 1], log)),
          total(byHand([false, "done"], log)),
          total(byHand([false, false, {}], log)),
          total(byHand([0n, 1n], log)),
          total(byHand([-0, Symbol()], log)),
        ];
        out.early = [firstOver([1, 5, 9], 4), firstOver(byHand([false, false, false, false, true], log), 1), firstOver(new Set([1, 2]), 5)];
        out.returns = log.join();
        out.refused = [5, null, undefined, "text"].map(result => {
          try { total({ [Symbol.iterator]: () => ({ next: () => result }) }); return "no error"; } catch (error) { return error.name; }
        });
      }
      return out;
    `;
    expect(await inEachTier(body)).toEqual(
      inBothTiers({
        arrays: [6, 4, 0, 4, 260],
        collections: [6, 3, 6, 9],
        dones: [15, 0, 0, 1, 0, 0],
        early: [5, 2, -1],
        returns: "return",
        refused: ["TypeError", "TypeError", "TypeError", "TypeError"],
      }),
    );
  });

  // A store into a hole that also changes how the array holds its elements is recorded in the profile of the store
  // (96d3b11e76). The store itself does what it did.
  test("stores into holes that change how the array holds its elements", async () => {
    const body = `
      function store(array, index, value) { array[index] = value; return array; }
      const show = array => Array.from({ length: array.length }, (_, index) => (index in array ? array[index] : "hole")).join();
      const out = {};
      for (let round = 0; round < 100; round++) {
        out.doubleIntoInt32 = show(store([1, , 3], 1, 1.5));
        out.objectIntoInt32 = show(store([1, , 3], 1, "text"));
        out.objectIntoDouble = show(store([1.5, , 3.5], 1, "text"));
        out.pastTheEnd = show(store([1, 2], 4, 0.5));
        out.intoEmpty = show(store([], 0, 1.5));
        out.intoArrayOfHoles = show(store(new Array(3), 1, 2.5));
        out.intoFrozen = show(store(Object.freeze([1, , 3]), 1, 2.5));
        out.nanIntoInt32 = show(store([1, , 3], 1, NaN));
      }
      // A setter on the prototype takes a store into a hole, and the hole stays.
      const log = [];
      Object.defineProperty(Array.prototype, 1, { set(value) { log.push(value); }, get() { return "inherited"; }, configurable: true });
      const withHole = store([0, , 2], 1, 5.5);
      out.intoHoleWithSetter = [Object.hasOwn(withHole, 1) ? "own" : "hole", withHole[1], log.join()];
      delete Array.prototype[1];
      return out;
    `;
    expect(await inEachTier(body)).toEqual(
      inBothTiers({
        doubleIntoInt32: "1,1.5,3",
        objectIntoInt32: "1,text,3",
        objectIntoDouble: "1.5,text,3.5",
        pastTheEnd: "1,2,hole,hole,0.5",
        intoEmpty: "1.5",
        intoArrayOfHoles: "hole,2.5,hole",
        intoFrozen: "1,hole,3",
        nanIntoInt32: "1,NaN,3",
        intoHoleWithSetter: ["hole", "inherited", "5.5"],
      }),
    );
  });

  // On ARM64 the table of where the lines of a source start is made from 64 bytes of text at a time (f2bcfa418d). A
  // line ends at LF, at CR, at CR LF as one, and in 16-bit text at U+2028 and U+2029, wherever in a block they are.
  test("an error says its line behind every kind of line terminator", () => {
    const terminators = { LF: "\n", CR: "\r", CRLF: "\r\n", LS: "\u2028", PS: "\u2029" };
    const lineOf = (source: string) => {
      try {
        (0, eval)(source);
      } catch (error) {
        return (error as Error & { line: number }).line;
      }
      return -1;
    };
    const wrong: unknown[] = [];
    for (const [name, terminator] of Object.entries(terminators)) {
      // A comment of each length puts the terminator before, on and behind the edge of a block of 64 and of 32.
      for (const wide of [false, true]) {
        for (const length of [0, 1, 29, 30, 31, 32, 33, 61, 62, 63, 64, 65, 66, 127, 128, 129]) {
          for (const lines of [1, 2, 3, 5]) {
            const comment = "//" + (wide ? "\u4e2d" : "") + Buffer.alloc(length, "c").toString();
            const source =
              Array.from({ length: lines }, () => comment + terminator).join("") + "throw new Error('here')";
            if (source.length >= 1000) continue;
            const line = lineOf(source);
            if (line !== lines + 1) wrong.push([name, wide, length, lines, line]);
          }
        }
      }
      // Many more line ends than a block has room for in its two first places, and than the table collects at a time.
      for (const count of [70, 300, 450]) {
        const line = lineOf(Array.from({ length: count }, () => terminator).join("") + "throw new Error('here')");
        if (line !== count + 1) wrong.push([name, "run", count, line]);
      }
    }
    // Every kind in one text, and a CR LF that the edge of a block divides.
    const mixed =
      "//" + Buffer.alloc(61, "c").toString() + "\r\n" + "//c\r" + "//c\n" + "\u2028" + "//c\u2029" + "\r\n\r\n";
    expect({ wrong: wrong.slice(0, 5), mixed: lineOf(mixed + "throw new Error('here')") }).toEqual({
      wrong: [],
      mixed: 8,
    });
  });

  // An ArrayBuffer keeps the list of the views and wrappers that point to it, with room for four of them in the first
  // allocation now (c3d313527819). Each of them hears of a transfer, however many there are.
  test("a buffer with many views tells each of them that it is gone", () => {
    // A DataView of a detached buffer throws where a typed array says 0.
    const lengthOf = (view: ArrayBufferView) => {
      try {
        return view.byteLength;
      } catch (error) {
        return (error as Error).name;
      }
    };
    for (const count of [1, 2, 3, 4, 5, 6, 12, 40]) {
      const buffer = new ArrayBuffer(64);
      const kinds = [Uint8Array, DataView, Float64Array, Int16Array, Uint32Array, BigInt64Array, Uint8ClampedArray];
      const views = Array.from({ length: count }, (_, index) => new kinds[index % kinds.length](buffer));
      const moved = structuredClone(buffer, { transfer: [buffer] });
      expect({
        count,
        detached: buffer.detached,
        lengths: views.map(lengthOf),
        moved: moved.byteLength,
      }).toEqual({
        count,
        detached: true,
        lengths: views.map(view => (view instanceof DataView ? "TypeError" : 0)),
        moved: 64,
      });
    }
    const resizable = new ArrayBuffer(8, { maxByteLength: 64 });
    const tracking = Array.from({ length: 9 }, (_, index) => new (index % 2 ? Uint8Array : DataView)(resizable));
    resizable.resize(32);
    expect([...new Set(tracking.map(view => view.byteLength))]).toEqual([32]);
    const memory = new WebAssembly.Memory({ initial: 1, maximum: 4 });
    const before = memory.buffer;
    const onMemory = Array.from({ length: 7 }, () => new Uint8Array(before));
    memory.grow(1);
    expect({ old: [...new Set(onMemory.map(view => view.byteLength))], now: memory.buffer.byteLength }).toEqual({
      old: [0],
      now: 2 * 65536,
    });
  });

  // String::fromUTF8ReplacingInvalidSequences() tries the conversion of valid text first, and starts over with the one
  // that replaces when it meets an invalid sequence (5aa15e3cf65f). The values of a query string are decoded with it.
  // TextDecoder has its own decoder and says what the text is.
  test("a query string with invalid UTF-8 decodes as TextDecoder decodes the bytes", () => {
    const cjk = new TextEncoder().encode(Array.from({ length: 120 }, () => "\u4e2d\u6587").join(""));
    const cases: Record<string, number[]> = {
      "empty": [],
      "ASCII": [0x61, 0x62, 0x63],
      "valid and long": [...cjk],
      "valid, four bytes": [0xf0, 0x9f, 0x98, 0x80, 0x61],
      "invalid first": [0xff, 0xe4, 0xb8, 0xad],
      "invalid behind long valid text": [...cjk, 0xe4, 0xff, 0x41, ...cjk.slice(0, 30)],
      "cut off at the end": [...cjk, 0xe4, 0xb8],
      "cut off four bytes": [0x61, 0xf0, 0x9f, 0x98],
      "overlong": [0xc0, 0xaf, 0x61],
      "a surrogate": [0xed, 0xa0, 0x80, 0x62],
      "past U+10FFFF": [0xf4, 0x90, 0x80, 0x80],
      "continuation bytes alone": [0x80, 0xbf, 0x80],
      "Latin-1 bytes": Array.from({ length: 300 }, () => 0xe9),
    };
    const escaped = (bytes: number[]) => bytes.map(byte => "%" + byte.toString(16).padStart(2, "0")).join("");
    const differences: string[] = [];
    const replaced: Record<string, number> = {};
    for (const [name, bytes] of Object.entries(cases)) {
      const expected = new TextDecoder().decode(Uint8Array.from(bytes));
      const decoded = new URLSearchParams("key=" + escaped(bytes)).get("key");
      if (decoded !== expected) differences.push(name);
      replaced[name] = expected.split("\ufffd").length - 1;
    }
    expect({ differences, replaced }).toEqual({
      differences: [],
      replaced: {
        "empty": 0,
        "ASCII": 0,
        "valid and long": 0,
        "valid, four bytes": 0,
        "invalid first": 1,
        "invalid behind long valid text": 2,
        "cut off at the end": 1,
        "cut off four bytes": 1,
        "overlong": 2,
        "a surrogate": 3,
        "past U+10FFFF": 4,
        "continuation bytes alone": 3,
        "Latin-1 bytes": 300,
      },
    });
  });
});
