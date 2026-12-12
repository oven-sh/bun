import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { groups, program } from "./read-history-generator.mjs";

const millisecondsOfGroup = 300;

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.each([
  ["interpreted", null],
  ["compiled", []],
  ["compiled with everything shared", ["--aot-testing=ShareEverything"]],
])("readers see the history of a place in order, %s", (_, flags) => {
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
  test.each(Object.keys(groups))("%s", async group => {
    const { length } = groups[group];
    const result = await run(...command, group, `${millisecondsOfGroup / length}`);
    expect(result).toEqual({ stdout: `${length}\n`, stderr: "", exitCode: 0 });
  });
});

// The keys are computed, so the compiler leaves the definition to the runtime, which repeats it from its cache after the first round.
test("a getter that is being defined can be read as soon as the object has it", async () => {
  using dir = tempDir("threads-read-history", {
    "program.js": `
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
      console.log(reader.join());`,
  });
  const source = join(String(dir), "program.js");
  const executable = join(String(dir), isWindows ? "program.exe" : "program");
  expect(await run(bunExe(), "compile", source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  expect(await run(executable)).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
}, 120_000);
