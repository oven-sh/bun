import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { fenceAt, groups, program } from "./read-history-generator.mjs";
import { badSchedules, run, type Schedule, withoutJIT } from "./schedules";

const millisecondsOfGroup = 300;
const allGroups = Object.keys(groups);

async function compileAndRun(text: string, schedule?: Schedule) {
  using dir = tempDir("threads-read-history", { "program.js": text });
  const source = join(String(dir), "program.js");
  const executable = join(String(dir), isWindows ? "program.exe" : "program");
  expect(await run([bunExe(), "compile", source, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  return await run([executable], schedule);
}

const nothingWrong = { stdout: "0\n", stderr: "", exitCode: 0 };

describe.each([
  ["interpreted", null, allGroups],
  ["with the JIT", null, allGroups],
  ["compiled", [], allGroups],
  ["compiled with everything shared", ["--aot-testing=ShareEverything"], allGroups],
  ["compiled straight", ["--aot-testing=ForceStraightCompilation"], ["steps of for-in"]],
])("readers see the history of a place in order, %s", (way, flags, groupsToRun) => {
  let dir: ReturnType<typeof tempDir>;
  let command: string[];

  beforeAll(async () => {
    dir = tempDir("threads-read-history", { "program.mjs": program });
    const source = join(String(dir), "program.mjs");
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    command = flags ? [executable] : [bunExe(), "--useJSThreads", source];
    if (way === "interpreted") command.unshift(withoutJIT);
    if (flags) {
      expect(await run([bunExe(), "compile", ...flags, source, "--outfile", executable])).toMatchObject({
        exitCode: 0,
      });
    }
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  // Not concurrent: the races need their cores.
  test.each(groupsToRun)("%s", async group => {
    const { length } = groups[group];
    const result = await run([...command, group, `${millisecondsOfGroup / length}`]);
    expect(result).toEqual({ stdout: `${length}\n`, stderr: "", exitCode: 0 });
  });
});

// The keys are computed, so the compiler leaves the definition to the runtime, which repeats it from its cache after the first round.
test("a getter that is being defined can be read as soon as the object has it", async () => {
  const text = `
      const values = Array.from({ length: 9 }, (_, id) => ({ id })), valueAt = i => values[i % values.length];
      const keys = Array.from({ length: 4 }, (_, i) => "k" + i);
      const state = new Int32Array(64), isOver = 0, hasLooked = 16, fence = 40;
      const getterOf = value => ({ get: () => value, configurable: true, enumerable: true });
      function make() { const object = { k0: valueAt(0), k1: valueAt(1), k2: valueAt(2) }; return object; }
      function define(object, step, n) {
        switch (step % 2) {
          case 0: Object.defineProperty(object, keys[3], getterOf(valueAt(++n))); break;
          case 1: Object.defineProperty(object, "k3", { value: valueAt(++n), writable: true, configurable: true, enumerable: true });
        }
        return n;
      }
      function missesValue(latest) {
        const object = latest.object;
        for (let i = 0, has = false; i < 200; i++) {
          const value = object.k3;
          if (has && !value) return true;
          has = Object.hasOwn(object, "k3");
          ${fenceAt("state, fence")}
        }
        return false;
      }
      const fresh = () => ({ object: make() }), box = { latest: fresh() };
      const reader = new Thread(() => {
        let wrong = 0;
        while (!Atomics.load(state, isOver)) {
          const latest = box.latest;
          Atomics.store(state, hasLooked, 1);
          try { if (missesValue(latest)) wrong++; } catch (error) { wrong = String(error); }
        }
        return wrong;
      });
      function write() {
        for (let round = 0, end = Date.now() + 500; round < 14 || Date.now() < end; round++) {
          const latest = box.latest = fresh(), object = latest.object;
          for (let step = 0, n = 3; step < 2; step++) {
            if (step === (round / 7 | 0) % 2) for (Atomics.store(state, hasLooked, 0); !Atomics.load(state, hasLooked); );
            n = define(object, step, n);
          }
        }
      }
      write();
      Atomics.store(state, isOver, 1);
      console.log(reader.join());`;
  expect(await compileAndRun(text)).toEqual(nothingWrong);
}, 120_000);

test("an interpreted for-in skips a field of a compiled object that it has seen deleted", async () => {
  const text = `
      const state = new Int32Array(64), isOver = 0, hasLooked = 16, fence = 40, box = { latest: { a: 1, field: 2 } };
      const lacksField = object => { const lacks = object.field === undefined; ${fenceAt("state, fence")} return lacks; };
      // There is no such argument, but it hides the text from the compiler.
      const listsDeletedField = new Function("object", "lacksField", process.argv[9] ??
        "let lacks; for (const key in object) { if (key === 'field') return lacks; lacks = lacksField(object); }");
      const reader = new Thread(() => {
        let wrong = 0;
        while (!Atomics.load(state, isOver)) {
          const object = box.latest;
          Atomics.store(state, hasLooked, 1);
          try { for (let i = 0; i < 10; i++) if (listsDeletedField(object, lacksField)) wrong++; } catch (error) { wrong = String(error); }
        }
        return wrong;
      });
      for (let round = 0, end = Date.now() + 500; round < 14 || Date.now() < end; round++) {
        const object = box.latest = { a: 1, field: 2 };
        for (Atomics.store(state, hasLooked, 0); !Atomics.load(state, hasLooked); );
        for (let delay = round % 200; delay--; ) Atomics.load(state, isOver);
        delete object.field;
      }
      Atomics.store(state, isOver, 1);
      console.log(reader.join());`;
  expect(await compileAndRun(text)).toEqual(nothingWrong);
}, 120_000);

// The second element is written with the keys of the first. The owner has to be preempted between two of its stores.
test.if("on one core" in badSchedules)(
  "JSON.stringify() of an array has a field that the thread has already read",
  async () => {
    const text = `
      const state = new Int32Array(new SharedArrayBuffer(256)), isOver = 0, comparisons = 32;
      const record = () => ({ a: 1 }), box = { latest: record() }, first = record();
      const reader = new Thread(() => {
        let wrong = 0;
        while (!Atomics.load(state, isOver)) {
          const object = box.latest;
          if (object.field !== undefined) {
            Atomics.add(state, comparisons, 1);
            try { if (JSON.stringify([first, object]) !== '[{"a":1},{"a":1,"field":"v"}]') wrong++; } catch (error) { wrong = String(error); }
          }
          Atomics.wait(state, isOver, 0, 0.1);
        }
        return wrong;
      });
      for (const end = Date.now() + 1000; Atomics.load(state, comparisons) < 3 || Date.now() < end; ) {
        for (let i = 0; i < 1000; i++) { box.latest = record(); Atomics.load(state, isOver); box.latest.field = "v"; }
      }
      Atomics.store(state, isOver, 1);
      console.log(reader.join());`;
    expect(await compileAndRun(text, badSchedules["on one core"])).toEqual(nothingWrong);
  },
  120_000,
);

test("bun:sqlite binds every element of an array that is being sealed", async () => {
  const text = `
      import { Database } from "bun:sqlite";
      const query = new Database(":memory:").query("SELECT " + Array(20).fill("?").join(" + ") + " AS sum");
      const isOver = new Int32Array(1), box = { latest: [] };
      const sealer = new Thread(() => { while (!Atomics.load(isOver, 0)) Object.seal(box.latest); });
      let wrong = 0;
      for (let sealed = 0, end = Date.now() + 200; sealed < 10 || Date.now() < end; sealed += Object.isSealed(box.latest)) {
        if (query.get(box.latest = Array(20).fill(1)).sum !== 20) wrong++;
      }
      Atomics.store(isOver, 0, 1);
      sealer.join();
      console.log(wrong);`;
  expect(await run([bunExe(), "--useJSThreads", "-e", text])).toEqual(nothingWrong);
});

describe("for-in", () => {
  // In each round three threads test `isWrong` of a fresh `object` until the main one has done `change`, and then `isWrongAfter`.
  const race = ({ make, change, isWrong, isWrongAfter = "false", readsBefore = 0, objectsBefore = 0 }) => `
      const state = new Int32Array(96), isOver = 0, begun = 16, ready = 32, changed = 48, done = 64;
      function keysOf(object) { let keys = ""; for (const key in object) keys += key; return keys; }
      const names = Array.from({ length: 200 }, (_, i) => "n" + i);
      const fresh = round => { ${make}; return object; }, box = { latest: fresh(0) };
      for (let i = 0; i < ${objectsBefore}; i++) box.latest = fresh(-i);
      const threads = [0, 1, 2].map(me => new Thread(() => {
        for (let round = 1, wrong = 0; ; round++) {
          while (Atomics.load(state, begun) !== round) if (Atomics.load(state, isOver)) return wrong;
          const object = box.latest, count = test => { try { wrong += test(); } catch (error) { wrong = String(error); } };
          for (let i = 0; i < ${readsBefore}; i++) count(() => ${isWrong});
          Atomics.add(state, ready, 1);
          do count(() => ${isWrong}); while (Atomics.load(state, changed) !== round);
          count(() => ${isWrongAfter});
          Atomics.add(state, done, 1);
        }
      }));
      for (let round = 1, end = Date.now() + 500; round < 14 || Date.now() < end; round++) {
        const object = box.latest = fresh(round);
        Atomics.store(state, begun, round);
        while (Atomics.load(state, ready) !== 3 * round);
        for (let delay = round * 97 % 4999; delay--; ) Atomics.load(state, isOver);
        ${change};
        Atomics.store(state, changed, round);
        while (Atomics.load(state, done) !== 3 * round);
      }
      Atomics.store(state, isOver, 1);
      console.log(threads.reduce((sum, thread) => sum + thread.join(), 0));`;

  const eachField = (text: (index: number) => string) => Array.from({ length: 23 }, (_, i) => text(i)).join(" ");
  const cases = {
    // An object gets a key order of its own once its layout has no numbered ones left. Readers share a lock once they have contended for it.
    "leaves the key order alone while other threads list the keys": {
      make: `const object = {};
        for (let i = 0, seed = round; i < 40; i++) {
          switch ((seed = Math.imul(seed, 1103515245) + 12345 >>> 0) % 23) { ${eachField(i => `case ${i}: object.f${i} = 1; break;`)} }
        }
        ${eachField(i => `delete object.f${i};`)}
        object.last = 1`,
      objectsBefore: 1000,
      readsBefore: 100,
      change: `if (keysOf(object) !== "last") console.log("wrong keys")`,
      isWrong: `me ? Object.keys(object).join() !== "last" : Object.values(object).join() !== "1"`,
    },
    "finds a key that a dictionary among the prototypes got during an earlier loop": {
      make: `const prototype = structuredClone({}), object = { __proto__: prototype, a: 1 };
        object[names[0] + "extra"] = 1;
        for (const name of names) prototype[name] = 1;
        delete prototype[names[0]]`,
      change: "Object.getPrototypeOf(object).field = 1",
      isWrong: `!keysOf(object).startsWith("an0extran1")`,
      isWrongAfter: `keysOf(object) !== "an0extra" + names.slice(1).join("") + "field"`,
    },
    "finds a key that the prototype of an array got during an earlier loop": {
      make: "const object = Object.setPrototypeOf([round, 2], structuredClone({}))",
      change: "Object.getPrototypeOf(object).field = 1",
      isWrong: `!keysOf(object).startsWith("01")`,
      isWrongAfter: `keysOf(object) !== "01field"`,
    },
  };

  test.each(Object.keys(cases))(
    "%s",
    async name => expect(await compileAndRun(race(cases[name]))).toEqual(nothingWrong),
    120_000,
  );
});
