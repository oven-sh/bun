import { describe, expect, test } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./schedules";

async function expectTrue(text: string) {
  using dir = tempDir("threads-compiled-stops", { "main.mjs": text });
  const executable = join(String(dir), isWindows ? "main.exe" : "main");
  const compiled = await run([bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", executable]);
  expect(compiled).toMatchObject({ exitCode: 0 });
  expect(await run([executable])).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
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
