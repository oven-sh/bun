import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { groups, program } from "./read-history-generator.mjs";

const millisecondsOfGroup = 300;
const allGroups = Object.keys(groups);

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

async function compileAndRun(text: string) {
  using dir = tempDir("threads-read-history", { "program.js": text });
  const source = join(String(dir), "program.js");
  const executable = join(String(dir), isWindows ? "program.exe" : "program");
  expect(await run(bunExe(), "compile", source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  return await run(executable);
}

const nothingWrong = { stdout: "0\n", stderr: "", exitCode: 0 };

describe.each([
  ["interpreted", null, allGroups],
  ["compiled", [], allGroups],
  ["compiled with everything shared", ["--aot-testing=ShareEverything"], allGroups],
  ["compiled straight", ["--aot-testing=ForceStraightCompilation"], ["steps of for-in"]],
])("readers see the history of a place in order, %s", (_, flags, groupsToRun) => {
  let dir: ReturnType<typeof tempDir>;
  let command: string[];

  beforeAll(async () => {
    dir = tempDir("threads-read-history", { "program.mjs": program });
    const source = join(String(dir), "program.mjs");
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    command = flags ? [executable] : [bunExe(), "--useJSThreads", source];
    if (flags) {
      expect(await run(bunExe(), "compile", ...flags, source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
    }
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  // Not concurrent: the races need their cores.
  test.each(groupsToRun)("%s", async group => {
    const { length } = groups[group];
    const result = await run(...command, group, `${millisecondsOfGroup / length}`);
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
          Atomics.add(state, fence, 0);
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
      const lacksField = object => { const lacks = object.field === undefined; Atomics.add(state, fence, 0); return lacks; };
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
  expect(await run(bunExe(), "--useJSThreads", "-e", text)).toEqual(nothingWrong);
});
