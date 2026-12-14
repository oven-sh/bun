import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.each([
  ["as analyzed", ["--aot-testing=AnalyzeSharing"]],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("%s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-assign", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    const fixture = join(import.meta.dir, "compiled-assign-fixture.js");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each([
    "sourceIsAssignedOnceToDictionary",
    "sourceIsAssignedOnceToInstance",
    "sourceIsAssignedOnceToUnusedObject",
    "publishedTargetGetsPropertiesInOrder",
    "newNamesAppearBetweenTheirFields",
    "fieldsAreCreatedInOrder",
    "targetIsPublishedByBuiltInMethod",
  ])("%s", async name => {
    expect(await run(executable, name)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });
});

// A copy that has just been made is repeated in bulk. Each has a program of its own, since which objects are shared decides the way.
describe("a repeated copy", () => {
  const toSharedTarget = (change: string, isRight: string) => ({
    setup: `
      function fill(target, source) { try { Object.assign(target, source); } catch {} }
      const source = [{ a: one, b: 2, c: 3, d: 4 }, { a: one, x: 1 }, { a: 1, y: 2 }, { a: 1, w: 3 }, { a: 2, v: 1 }][one - 1];`,
    change,
    round: `
      own[0] = Object.assign({ q: i }, source);
      const target = box.object = { q: i };
      Atomics.store(gate, 0, i + 1);
      for (let k = (i * 7) & 1023; k--; ) Atomics.load(gate, 100);
      fill(target, source);
      while (Atomics.load(gate, 32) <= i);
      if (!(${isRight})) wrong++;`,
  });
  const races = {
    "keeps a key that another thread adds": toSharedTarget("box.object.z = i", "Object.keys(target).length === 6"),
    "does not undo a freeze": toSharedTarget("Object.freeze(box.object)", "Object.isFrozen(target)"),
    "does not take a new accessor for a value": {
      setup: `
        const names = Array.from({ length: 5 + one }, (_, i) => "k" + i), last = names[4 + one];
        const getter = { get() { return 1; }, enumerable: true, configurable: true };
        function makeSource(i) { const source = { a: i, b: 2 }; for (const name of names) source[name] = 1; return source; }`,
      change: "Object.defineProperty(box.object, last, getter)",
      round: `
        const source = box.object = makeSource(i);
        own[1] = Object.assign({ q: i, a: 0, b: 0 }, source);
        Atomics.store(gate, 0, i + 1);
        do {
          const target = own[0] = { q: i, a: 0, b: 0 };
          Object.assign(target, source);
          if (target[last] !== 1) wrong++;
        } while (Atomics.load(gate, 32) <= i);`,
    },
  };

  // One at a time: both threads of a race need a core.
  test.each(Object.entries(races))(
    "%s",
    async (_, { setup, change, round }) => {
      using dir = tempDir("threads-compiled-assign", {
        "main.mjs": `
          const one = process.argv.length - 1, box = { object: null }, own = [null], gate = new Int32Array(new SharedArrayBuffer(512)), over = 1e9;
          ${setup}
          const thread = new Thread(() => {
            try {
              for (let i = 0; ; i++) {
                while (Atomics.load(gate, 0) <= i);
                if (Atomics.load(gate, 0) === over) return;
                ${change};
                Atomics.store(gate, 32, i + 1);
              }
            } finally { Atomics.store(gate, 32, over); }
          });
          let wrong = 0;
          for (let i = 0, end = performance.now() + 700; performance.now() < end; i++) { ${round} }
          Atomics.store(gate, 0, over);
          thread.join();
          console.log(wrong, own.length > 0);`,
      });
      const executable = join(String(dir), isWindows ? "program.exe" : "program");
      const compiled = await run(bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", executable);
      expect(compiled).toMatchObject({ exitCode: 0 });
      expect(await run(executable)).toEqual({ stdout: "0 true\n", stderr: "", exitCode: 0 });
    },
    120_000,
  );
});
