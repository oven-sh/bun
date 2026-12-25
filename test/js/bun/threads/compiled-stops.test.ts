import { describe, expect, test } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { badSchedules, compiled, interpreted, run, type Schedule } from "./schedules";

async function runCompiled(text: string, schedule?: Schedule) {
  using dir = tempDir("threads-compiled-stops", { "main.mjs": text });
  const executable = join(String(dir), isWindows ? "main.exe" : "main");
  const compiled = await run([bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", executable]);
  expect(compiled).toMatchObject({ exitCode: 0 });
  return await run([executable], schedule);
}

async function expectTrue(text: string, schedule?: Schedule) {
  expect(await runCompiled(text, schedule)).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
}

// One thread stops the others to make a change. It finds the main thread at the poll of a loop over what only that one uses.
type Scenario = { setup: string; change: string; round: string; isRight: string };

function testScenarios(scenarios: Record<string, Scenario>) {
  test.concurrent.each(Object.entries(scenarios))(
    "%s",
    (_, { setup, change, round, isRight }) =>
      expectTrue(`
          const progress = new Int32Array(new SharedArrayBuffer(12)), turns = 1e6;
          ${setup}
          const thread = new Thread(() => { while (Atomics.load(progress, 0) < 2); try { ${change} } finally { Atomics.store(progress, 1, 1); } });
          function round(own) { ${round} }
          let rounds = 0;
          for (let isLast = false; !isLast; Atomics.store(progress, 0, ++rounds)) { isLast = !!Atomics.load(progress, 1); progress[2] = round(own); }
          thread.join();
          console.log(${isRight});`),
    120_000,
  );
}

describe("no write is lost when a prototype begins to intercept indexes", () => {
  const elements = {
    setup: `class List extends Array {} const above = List.prototype, own = new List(); for (let i = 0; i < 100; i++) own.push(0);`,
    round: `let hash = 0; for (let pass = 0; pass < 1e4; pass++) for (let i = 0; i < own.length; i++) { own[i] = own[i] + 1; hash = (hash * 31 + own[i]) | 0; } return hash;`,
    isRight: `own[0] === rounds * 1e4 && own[99] === rounds * 1e4`,
  };
  const names = {
    setup: `
      const above = {}, own = Object.setPrototypeOf(JSON.parse('{ "z' + process.argv[2] + '": 0, "0": 0 }'), above);
      own.a = own.b = own.c = own.d = own.e = own.f = own.g = own.h = own.i = 0; own.count = 0;`,
    round: `for (let i = 0; i < turns; i++) own.count += 1;`,
    isRight: `own.count === rounds * turns`,
  };
  const unrelated = `const other = {}; Object.setPrototypeOf([1], other); Object.defineProperty(other, 5, { get() {} });`;
  const changes = {
    "an accessor": `Object.defineProperty(above, 5e6, { get: () => 7, set(value) {} });`,
    "a read-only element": `Reflect.defineProperty(above, "5000000", { value: 7 });`,
    "a getter": `above.__defineGetter__(5e6, () => 7);`,
    "frozen": `above[5e6] = 7; Object.freeze(above);`,
    "a prototype with an accessor": `Object.setPrototypeOf(above, { get 5000000() { return 7; } });`,
    "a proxy as its prototype": `Object.setPrototypeOf(above, new Proxy({}, { get: () => 7, set: () => true }));`,
  };
  const scenarios: Record<string, Scenario> = {
    "the elements of an unrelated list": { ...elements, change: unrelated },
    "the names of an unrelated object": { ...names, change: unrelated },
  };
  for (const [what, heir] of Object.entries({ elements, names })) {
    for (const [how, change] of Object.entries(changes)) {
      const isRight = `${heir.isRight} && (Reflect.set(own, 5e6, 1), own[5e6] === 7)`;
      scenarios[`the ${what} of an heir whose prototype gets ${how}`] = { ...heir, change, isRight };
    }
  }
  testScenarios(scenarios);
});

const fillAbove = "for (let k = 0; k < 100; k++) above[k] = 7;";

test.concurrent.each([
  ["gets an accessor", "new Map()", "", "Object.defineProperty(above, 3, accessor)"],
  ["gets a read-only element", "new Map()", "", "Object.defineProperty(above, 3, { value: 7 })"],
  ["is frozen", "new Map()", fillAbove, "Object.freeze(above)"],
  ["is frozen above a literal", "{ middle: i }", fillAbove, "Object.freeze(above)"],
])(
  "an heir finds the setter of its new chain although the old one %s at that moment",
  (_, middle, setup, change) =>
    expectTrue(`
      const step = new Int32Array(new SharedArrayBuffer(512)), withSetter = { set 3(value) {} }, accessor = { set(value) {} }, chains = [];
      new Thread(() => {}).join();
      Object.create(withSetter);
      for (let i = 0; i < 100; i++) {
        const above = { tag: i };
        ${setup}
        const middle = Object.setPrototypeOf(${middle}, above);
        chains.push({ above, middle, heir: Object.setPrototypeOf([1, 2], middle) });
      }
      const thread = new Thread(() => chains.forEach(({ above }, i) => {
        while (Atomics.load(step, 0) <= i);
        Atomics.store(step, 96, i + 1);
        ${change};
        Atomics.store(step, 32, i + 1);
      }));
      chains.forEach(({ middle }, i) => {
        Atomics.store(step, 0, i + 1);
        while (Atomics.load(step, 96) <= i);
        Object.setPrototypeOf(middle, withSetter);
        while (Atomics.load(step, 32) <= i);
      });
      thread.join();
      console.log(chains.every(({ heir }) => (heir[3] = 1, !Object.hasOwn(heir, 3))));`),
  120_000,
);

test.concurrent.each(["Object.setPrototypeOf(middle, withSetter)", "Object.defineProperty(middle, 3, accessor)"])(
  "an heir finds the setter of %s at once although its prototype gets an accessor at that moment",
  change =>
    expectTrue(`
      const step = new Int32Array(new SharedArrayBuffer(512)), withSetter = { set 3(value) {} }, accessor = { set(value) {} }, chains = [];
      new Thread(() => {}).join();
      Object.create(withSetter);
      for (let i = 0; i < 100; i++) {
        const middle = { tag: i };
        chains.push({ middle, heir: Object.setPrototypeOf([1, 2], middle) });
      }
      const thread = new Thread(() => chains.forEach(({ middle }, i) => {
        while (Atomics.load(step, 0) <= i);
        Atomics.store(step, 96, i + 1);
        Object.defineProperty(middle, 7, accessor);
      }));
      chains.forEach(({ middle, heir }, i) => {
        Atomics.store(step, 0, i + 1);
        while (Atomics.load(step, 96) <= i);
        for (let k = i % 30; k--; ) Atomics.load(step, 64);
        ${change};
        heir[3] = 1;
      });
      thread.join();
      console.log(chains.every(({ heir }) => !Object.hasOwn(heir, 3)));`),
  120_000,
);

// The same stop let in the other half of a cycle. The long chain gives the accessor time to come between the checks and the change.
test.concurrent(
  "no stop comes between the checks of setPrototypeOf() and its change",
  () =>
    expectTrue(`
      const step = new Int32Array(new SharedArrayBuffer(1024)), accessor = { set(value) {} }, chains = [];
      new Thread(() => {}).join();
      let deep = new Map();
      for (let i = 0; i < 2000; i++) deep = Object.setPrototypeOf(new Map(), deep);
      for (let i = 0; i < 150; i++) {
        const above = Object.setPrototypeOf({ tag: i }, deep), object = new Map(), prototype = Object.setPrototypeOf(new Map(), above);
        chains.push({ above, object, prototype, heirs: [Object.create(object), Object.create(prototype)], last: null });
      }
      const inStep = (word, delay, change) => new Thread(() => {
        try {
          chains.forEach((chain, i) => {
            while (Atomics.load(step, 0) <= i);
            for (let k = delay(i); k--; ) Atomics.load(step, 200);
            change(chain);
            Atomics.store(step, word, i + 1);
          });
        } finally { Atomics.store(step, word, chains.length); }
      });
      const threads = [
        inStep(32, i => (i * 370) % 20000, chain => Object.defineProperty(chain.above, 7, accessor)),
        inStep(64, () => 2000, chain => { chain.last = Object.getPrototypeOf(Object.preventExtensions(chain.object)); }),
      ];
      chains.forEach(({ object, prototype }, i) => {
        Atomics.store(step, 0, i + 1);
        Reflect.setPrototypeOf(object, prototype);
        while (Atomics.load(step, 32) <= i || Atomics.load(step, 64) <= i);
      });
      for (const thread of threads) thread.join();
      console.log(chains.every(({ object, last }) => Object.getPrototypeOf(object) === last));`),
  120_000,
);

test.concurrent.each(["new Map()", "{ tag: 1 }"])(
  "the heap is not walked again when %s intercepts indexes itself and gets another prototype",
  made =>
    expectTrue(`
      new Thread(() => {}).join();
      const ballast = Array.from({ length: 2e5 }, (_, i) => [i]), tops = [{}, {}], middle = ${made}, heir = Object.setPrototypeOf([1, 2], middle);
      function time(change) { const start = performance.now(); change(); return performance.now() - start; }
      const withWalk = time(() => Object.defineProperty(middle, 3, { set(value) {} }));
      let least = Infinity;
      for (let i = 0; i < 20; i++) least = Math.min(least, time(() => Object.setPrototypeOf(middle, tops[i & 1])));
      heir[3] = 1;
      console.log(least * 10 < withWalk && !Object.hasOwn(heir, 3) && ballast[process.argv.length].length === 1);`),
  120_000,
);

test.concurrent(
  "no stop comes between the read and the write of Atomics.add() on an element of a prototype",
  () =>
    expectTrue(`
      const arrived = new Int32Array(new SharedArrayBuffer(4)), prototypes = [], heirs = [];
      for (let i = 0; i < 40; i++) {
        const above = { tag: i };
        ${fillAbove}
        heirs.push(Object.create(above));
        prototypes.push(i & 1 ? Object.seal(above) : above);
      }
      const add = () => prototypes.forEach((above, i) => {
        for (Atomics.add(arrived, 0, 1); Atomics.load(arrived, 0) < 2 * (i + 1); );
        for (let k = 0; k < 50; k++) Atomics.add(above, 3, 1);
      });
      const thread = new Thread(add);
      add();
      thread.join();
      console.log(heirs.every(heir => heir[3] === 107));`),
  120_000,
);

// The first read of `crypto` adds to Crypto.prototype. While one thread lists that, a second is held up in this read, and the loop waits for the second.
// While a list is held, a build with assertions needs none of that timing: it refuses to make any built-in.
test.concurrent(
  "a loop that is the first to use a built-in does not store to a buffer that is transferred meanwhile",
  async () => {
    const uses = {
      inVariable: "if (i === n) found = crypto;",
      inLocal: "if (i === n) local = crypto;",
      inField: "if (i === n) box.value = crypto;",
      compared: "if (i === n && kind === crypto) local = 1;",
      testedWithListHeld: "if (list[i] === 3 && type === WeakRef) count++;",
    };
    const loops = Object.entries(uses).map(
      ([name, use]) => `function ${name}(n) {
        const box = new Box();
        let local, count = 0;
        for (let round = 0; round < n; round++) for (let i = 0; i < view.length; i++) { ${use} view[i] = 1; }
        return [found, local, box, count];
      }`,
    );
    const text = `
      class Box { value = null; }
      let found, kind = Math, type = Float64Array;
      if (process.argv.length > 9) { kind = crypto; type = WeakRef; }
      for (let i = 0; i < 20000; i++) Crypto.prototype["p" + i] = i;
      const buffer = new ArrayBuffer(4096), view = new Int32Array(buffer), list = [], arrived = new Int32Array(new SharedArrayBuffer(4));
      for (let i = 0; i < view.length; i++) list.push(i);
      function beginAfter(milliseconds) {
        for (Atomics.add(arrived, 0, 1); Atomics.load(arrived, 0) < 4; );
        for (const end = performance.now() + milliseconds; performance.now() < end; );
      }
      ${loops.join("\n")}
      const name = process.argv[2], n = process.argv.length;
      const threads = [
        new Thread(() => { beginAfter(0); return Object.getOwnPropertyDescriptors(Crypto.prototype); }),
        new Thread(() => { beginAfter(0.5); return crypto; }),
        new Thread(() => { beginAfter(1); ${Object.keys(uses)
          .map(name => `if (name === "${name}") return ${name}(n);`)
          .join(" ")} }),
      ];
      beginAfter(2);
      const moved = new Int32Array(buffer.transfer()), before = Atomics.load(moved, 1000);
      list.push(0);
      for (const thread of threads) thread.join();
      console.log(name, moved[1000] - before);`;
    using dir = tempDir("threads-compiled-stops", { "main.mjs": text });
    const executable = join(String(dir), isWindows ? "main.exe" : "main");
    expect(await run([bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", executable])).toMatchObject({
      exitCode: 0,
    });
    const names = Object.keys(uses).flatMap(name => [name, name, name]);
    const results = [];
    for (const name of names) results.push(await run([executable, name]));
    expect(results).toEqual(names.map(name => ({ stdout: name + " 0\n", stderr: "", exitCode: 0 })));
  },
  120_000,
);

test.concurrent(
  "a loop runs no code of the library for a built-in that it never gets to compare with",
  () =>
    expectTrue(`
      const one = process.argv.length - 1, buffer = new ArrayBuffer(4096), view = new Int32Array(buffer);
      let lazy = null, kind = Reflect;
      function load() { kind = lazy = Bun.$; return lazy; }
      if (one > 9) load();
      function loop(at) { let count = 0; for (let i = 0; i < view.length; i++) { const held = lazy; if (i === at && held !== null && kind === held) count++; view[i] = 1; } return count; }
      new Thread(() => { if (one > 5) buffer.transfer(); }).join();
      const count = loop(-one);
      // The shell takes the environment when it is made.
      process.env = { WHEN: "late" };
      console.log(count + (await load()\`echo $WHEN\`.text()).trim() === "0late");`),
  120_000,
);

test.concurrent.each([
  ["[{ round }]", "concat(3)", `Object.defineProperty(object, "constructor", { value: odd })`],
  ["[{ round }]", "concat(3)", `Object.defineProperty(object, key, { get: () => odd })`],
  ["[{ round }]", "concat(3)", `Reflect.set({}, key, odd, object)`],
  ["[{ round }]", "concat(3)", `new Proxy(object, {}).constructor = odd`],
  ["[{ round }]", "concat(3)", `new Stamp(object)`],
  ["[{ round }]", "concat(3)", `Object.assign(object, { other: 1 }, { [key]: odd })`],
  ["[{ round }]", "concat(3)", `require("bun:test").spyOn(object, key).mockImplementation(makeOdd)`],
  ["[{ round }]", "concat(3)", `require("bun:test").spyOn(object, key, "get").mockReturnValue(odd)`],
  ["[{ round }]", "toString()", `object.join = makeOdd`],
  ["new Date(NaN)", "toJSON() ?? 1", `Object.setPrototypeOf(object, OddDate.prototype)`],
  ["Promise.resolve(round)", "finally()", `object.then = makeOdd`],
  ["new Uint8Array(2)", "slice()", `object.constructor = { [Symbol.species]: makeOddView }`],
  ["new Uint8Array(2)", "subarray(0)", `object.constructor = { [Symbol.species]: makeOddView }`],
])(
  "%s.%s races with %s",
  (make, call, change) =>
    expectTrue(`
      const done = new Int32Array(new SharedArrayBuffer(128)), key = JSON.parse('"constructor"');
      function makeOdd() { return { isOdd: true }; }
      function makeOddView() { return Object.assign(new Float64Array(2), makeOdd()); }
      const odd = { [Symbol.species]: makeOdd };
      class OddDate extends Date { valueOf() { return 1; } toISOString() { return makeOdd(); } }
      class Stamp extends function (object) { return object; } { ["constructor"] = odd; }
      let next = null, isOver = false, isRight = true;
      const thread = new Thread(() => {
        for (let round = 0; !isOver; ) {
          const object = next;
          if (!object) continue;
          next = null;
          for (let delay = round++ % 64; delay--; ) Atomics.load(done, 16);
          try { ${change}; } finally { Atomics.store(done, 0, 1); }
        }
      });
      for (let round = 0; round < 300 && isRight; round++) {
        const object = ${make}, results = [];
        Atomics.store(done, 0, 0);
        next = object;
        while (!Atomics.load(done, 0)) if (results.length < 100) results.push(object.${call});
        isRight = results.every(Boolean) && (object.${call}).isOdd;
      }
      isOver = true;
      thread.join();
      console.log(isRight);`),
  120_000,
);

test.concurrent.each([true, false])(
  "no stop comes between the read and the write of Atomics.add() on an array's constructor, enumerable: %p",
  enumerable =>
    expectTrue(`
      const list = Object.defineProperty([1], "constructor", { value: 0, writable: true, configurable: true, enumerable: ${enumerable} }), arrived = { count: 0 };
      const threads = [0, 1].map(() => new Thread(() => {
        Atomics.add(arrived, "count", 1);
        while (Atomics.load(arrived, "count") < 2);
        for (let i = 0; i < 1000; i++) Atomics.add(list, "constructor", 1);
      }));
      for (const thread of threads) thread.join();
      console.log(list.constructor === 2000);`),
  120_000,
);

describe("a store that gives an array its constructor", () => {
  const lists = `
    const lists = Array.from({ length: 200 }, (_, i) => [i]), arrived = new Int32Array(lists.length);
    function forEachList(change) {
      return lists.map((list, i) => { for (Atomics.add(arrived, i, 1); Atomics.load(arrived, i) < 2; ); return change(list); });
    }`;

  test.concurrent.each([
    "list",
    "new Proxy(new Proxy(list, {}), {})",
    `new Proxy(list, JSON.parse("{}"))`,
    `new Proxy(list, JSON.parse('{ "defineProperty": null }'))`,
  ])(
    "to %s does not undo a definition by another thread",
    receiver =>
      expectTrue(`${lists}
        const thread = new Thread(forEachList, list => Reflect.set(${receiver}, "constructor", 1));
        forEachList(list => Reflect.defineProperty(list, "constructor", { value: 2, writable: false, configurable: true }));
        thread.join();
        console.log(lists.every(list => list.constructor === 2));`),
    120_000,
  );

  test.concurrent(
    "stops no thread, unlike a new prototype",
    async () => {
      const text = `${lists}
        const thread = new Thread(forEachList, list => list.slice());
        forEachList(list => list[0] === 100 ? Object.setPrototypeOf(list, Object.create(Array.prototype)) : (list.constructor = Object));
        thread.join();`;
      const { stderr, exitCode } = await runCompiled(text, { env: { BUN_JSC_logGC: "1" } });
      expect(stderr.split("one stopped the others").length - 1).toBeWithin(1, 50);
      expect(exitCode).toBe(0);
    },
    120_000,
  );

  test.concurrent(
    "comes before a setter that another thread defines, or calls it",
    () =>
      expectTrue(`${lists}
        const thread = new Thread(forEachList, list => Reflect.set(list, "constructor", 1));
        forEachList(list => Reflect.defineProperty(list, "constructor", { set(value) { list.push(value); } }));
        console.log(thread.join().every(Boolean) && lists.every(list => list.propertyIsEnumerable("constructor") === (list.length === 1)));`),
    120_000,
  );
});

test.concurrent(
  "search() throws only where it would write a read-only lastIndex",
  () =>
    expectTrue(`
      function search(regExp) { try { let at; for (const _ of process.argv) at = "abc".search(regExp); return at; } catch (error) { return error.name; } }
      console.log(new Thread(() => ["", "g", "y"].every(flags => [0, -0, 1, "0"].every(value => [true, false].every(writable => {
        const regExp = Object.defineProperty(new RegExp("a", flags), "lastIndex", { value, writable });
        return search(regExp) === (writable || (!flags && Object.is(value, 0)) ? 0 : "TypeError") && Object.is(regExp.lastIndex, value);
      })))).join());`),
  120_000,
);

test.concurrent(
  "toJSON() of a shared Date gives its text, or null",
  () =>
    expectTrue(`
      const dates = [0, NaN, 8.64e15].map(time => new Date(time)), texts = [];
      const thread = new Thread(() => { for (const date of dates) texts.push(date.toJSON()); });
      if (process.argv[2]) for (const date of dates) Object.setPrototypeOf(date, JSON.parse(process.argv[2]));
      thread.join();
      console.log(Bun.deepEquals(texts, ["1970-01-01T00:00:00.000Z", null, "+275760-09-13T00:00:00.000Z"], true));`),
  120_000,
);

async function compileAndRunEach(text: string, names: string[]) {
  using dir = tempDir("threads-compiled-stops", { "main.mjs": text });
  const executable = join(String(dir), isWindows ? "main.exe" : "main");
  const compiled = await run([bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", executable]);
  expect(compiled).toMatchObject({ exitCode: 0 });
  const results = [];
  for (const name of names) results.push(await run([executable, name]));
  return results;
}

// One thread lists Crypto.prototype, which holds up a second in the first read of `crypto`. The store waits for the second, behind its tests.
test.concurrent.each(["Object.freeze", "Thread.restrict"])(
  "a store that is the first to use a built-in is not made after %s() has returned",
  async change => {
    const text = `
      class Box { value = null; }
      for (let i = 0; i < 20000; i++) Crypto.prototype["p" + i] = i;
      const box = new Box(), arrived = new Int32Array(new SharedArrayBuffer(4)), name = process.argv[2], n = process.argv.length;
      function beginAfter(milliseconds) {
        for (Atomics.add(arrived, 0, 1); Atomics.load(arrived, 0) < 4; );
        for (const end = performance.now() + milliseconds; performance.now() < end; );
      }
      function replaces() { for (let i = 0; i < 100 * n; i++) if (i === n) box.value = crypto; }
      function adds() { for (let i = 0; i < 100 * n; i++) if (i === n) box.added = crypto; }
      const threads = [
        new Thread(() => { beginAfter(0); return Object.getOwnPropertyDescriptors(Crypto.prototype); }),
        new Thread(() => { beginAfter(0.5); return crypto; }),
        new Thread(() => { beginAfter(1); try { name === "adds" ? adds() : replaces(); } catch {} }),
      ];
      const untyped = JSON.parse("0", () => box), count = () => Object.values(box).filter(Boolean).length;
      beginAfter(2);
      ${change}(untyped);
      const before = count();
      for (const thread of threads) thread.join();
      console.log(name, count() - before);`;
    const names = ["replaces", "adds"].flatMap(name => Array(5).fill(name));
    expect(await compileAndRunEach(text, names)).toEqual(
      names.map(name => ({ stdout: name + " 0\n", stderr: "", exitCode: 0 })),
    );
  },
  120_000,
);

// The cell for the test of the key is made under a lock. A build with assertions refuses any lock while a list is held.
test.concurrent(
  "a loop over a list is the first to test for a symbol",
  async () => {
    const text = `
      const keys = { weight: Symbol.for("weight"), tag: Symbol.toStringTag }, items = [], n = process.argv.length;
      for (let i = 0; i < 1024; i++) items.push({ i, [Symbol.for("weight")]: 1, [Symbol.toStringTag]: 2 });
      function sum() {
        let total = 0;
        for (let round = 0; round < n; round++) for (let i = 0; i < items.length; i++) total += items[i][keys.tag];
        return total;
      }
      const thread = new Thread(sum);
      if (n > 9) items.push(items[0]);
      console.log(thread.join());`;
    expect(await compileAndRunEach(text, ["sum"])).toEqual([{ stdout: "6144\n", stderr: "", exitCode: 0 }]);
  },
  120_000,
);

// The thread that lists Crypto.prototype holds the maker up in the initializer of `crypto`.
test.concurrent(
  "a module is found while the thread that has made it initializes something else",
  () =>
    expectTrue(`
      for (let i = 0; i < 100000; i++) Crypto.prototype["p" + i] = i;
      const step = new Int32Array(new SharedArrayBuffer(8));
      const after = (n, ms) => { while (Atomics.load(step, 0) < n); for (const end = Date.now() + ms; Date.now() < end; ); };
      let made;
      function use() { try { return typeof require("node:module").createRequire(process.execPath); } catch (error) { return error.message; } }
      const maker = new Thread(() => { try { made = require("node:module"); } finally { Atomics.store(step, 0, 1); } after(2, 3); Atomics.store(step, 0, 3); return crypto; });
      const lister = new Thread(() => { after(1, 0); Atomics.store(step, 0, 2); Object.getOwnPropertyDescriptors(Crypto.prototype); });
      after(3, 2);
      const during = use();
      maker.join();
      lister.join();
      console.log(during === "function" && use() === "function");`),
  120_000,
);

test.concurrent.each(["throw error", "return Promise.reject(error)"])(
  "an async function that another thread ends with `%s` before its caller waits is not an unhandled rejection",
  ending =>
    expectTrue(`
      const unhandled = [];
      process.on("unhandledRejection", error => unhandled.push(error));
      async function fail(gate, error) { await gate.promise; ${ending}; }
      async function open(gate) { new Thread(gate.resolve).join(); await 0; }
      async function attempt(gate) {
        fail(gate, "dropped");
        try { await Promise.all([fail(gate, "caught"), open(gate)]); } catch (error) { return error; }
      }
      const caught = await attempt(Promise.withResolvers());
      process.on("exit", () => console.log(caught === "caught" && unhandled.join() === "dropped"));`),
  120_000,
);

test.concurrent.each(
  Object.entries({ "by default": {}, ...badSchedules }).filter(([name]) => /default|one core/.test(name)),
)(
  "an awaited call that another thread rejects at once is not an unhandled rejection, %s",
  (_, schedule) =>
    expectTrue(
      `
      let unhandled = 0, next = null, isOver = false;
      process.on("unhandledRejection", () => unhandled++);
      async function inner(promise) { const list = [await promise]; list.push(await promise); return list[0]; }
      async function outer(promise) { return 1 + await inner(promise); }
      new Thread(async () => { while (!isOver) { next?.reject(1); await new Promise(setImmediate); } });
      await new Thread(async () => {
        for (let round = 0, end = Date.now() + 500; Date.now() < end; round++) {
          const gate = Promise.withResolvers();
          gate.promise.catch(() => {});
          next = gate;
          for (let i = 0; i < 20; i++) outer(gate.promise).catch(() => {});
          if (!(round & 15)) await new Promise(setImmediate);
        }
      }).asyncJoin();
      isOver = true;
      process.on("exit", () => console.log(unhandled === 0));`,
      schedule,
    ),
  120_000,
);

test.concurrent(
  "a call that Promise.all() does not come to is an unhandled rejection",
  () =>
    expectTrue(`
      process.on("unhandledRejection", error => console.log(error === "left"));
      async function fail(gate) { await gate.promise; throw "left"; }
      function attempt(first, gate) { Promise.all([first, fail(gate)]).catch(() => {}); new Thread(gate.resolve).join(); }
      attempt(Object.assign(Promise.resolve(), { then() { throw 1; } }), Promise.withResolvers());`),
  120_000,
);

describe.each(Object.entries({ interpreted, compiled }))("a Thread stops between two jobs, %s", (_, prepare) => {
  const command = prepare("job-polls-fixture.js");
  const oneCarrier = { env: { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" } };
  const drains = ["native handlers", "timers with native callbacks"];
  if (prepare === compiled) drains.push("resumed functions", "functions that resume each other");
  test.concurrent.each([
    ...drains.flatMap(drain => ["resize", "collection"].map(stop => [drain, stop])),
    ["a thenable that resolves with itself", "resize"],
    ["a thenable that resolves with itself", "resize behind a preemption"],
    ["a loop of awaits", "resize"],
  ])(
    "of %s, for a %s",
    async (drain, stop) => {
      expect(await run([...command(), drain, stop], oneCarrier)).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
    },
    60_000,
  );
});

test.concurrent(
  "a Thread is terminated between two jobs with native handlers",
  async () => {
    using dir = tempDir("threads-terminated-jobs", {
      "main.mjs": `
      const worker = new Worker(new URL("./worker.mjs", import.meta.url));
      worker.onmessage = ({ data }) => (console.log(data), worker.terminate());
      worker.onerror = ({ message }) => console.error(message);
      worker.addEventListener("close", () => console.log("closed"));`,
      "worker.mjs": `
      const begun = new Int32Array(new SharedArrayBuffer(4));
      new Thread(() => {
        const data = Promise.resolve(new Uint8Array(1e8));
        data.then(() => (Atomics.store(begun, 0, 1), Atomics.notify(begun, 0)));
        for (let i = 0; i < 3e4; i++) data.then(Bun.hash.xxHash32);
      });
      Atomics.wait(begun, 0, 0);
      postMessage("begun");`,
    });
    const result = await run([bunExe(), "--useJSThreads", join(String(dir), "main.mjs")]);
    expect(result).toEqual({ stdout: "begun\nclosed\n", stderr: "", exitCode: 0 });
  },
  60_000,
);

test.concurrent(
  "a Thread that drains jobs in a loop gives way to one that shares its stack",
  async () => {
    const script = `
    const { drainMicrotasks } = require("bun:jsc");
    const flags = new Int32Array(new SharedArrayBuffer(12)), data = new Uint8Array(6e7);
    const set = index => (Atomics.store(flags, index, 1), Atomics.notify(flags, index));
    new Thread(() => (set(0), Atomics.wait(flags, 1, 0), set(2)));
    Atomics.wait(flags, 0, 0);
    await new Thread(() => {
      for (set(1); !Atomics.load(flags, 2); drainMicrotasks()) Bun.hash.xxHash32(data);
    }).asyncJoin();
    console.log(true);`;
    const env = {
      BUN_JSC_jsThreadCarriers: "1",
      BUN_JSC_jsThreadSpareCarriers: "0",
      BUN_JSC_jsThreadStacksPerCarrier: "1",
    };
    expect(await run([bunExe(), "--useJSThreads", "-e", script], { env })).toEqual({
      stdout: "true\n",
      stderr: "",
      exitCode: 0,
    });
  },
  60_000,
);
