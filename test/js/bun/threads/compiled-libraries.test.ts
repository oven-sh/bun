import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

async function runAndCountStops(...cmd: string[]) {
  const { stdout, stderr, exitCode } = await run(cmd, { BUN_JSC_logGC: "1" });
  return {
    stdout,
    error: stderr.match(/error: .*/i)?.[0],
    stops: stderr.split("one stopped the others").length - 1,
    exitCode,
  };
}

describe.each([
  ["as analyzed", []],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("%s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-libraries", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    const fixture = join(import.meta.dir, "compiled-libraries-fixture.js");
    expect(await run([bunExe(), "compile", ...flags, fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each([
    ["deleteFromUnknownObject", 0],
    ["otherTypeInGuessedField", 0],
    ["freezeUnknownLiteral", 0],
    ["freezeInstanceOfSubclass", 0],
    ["preventExtensions", 0],
    ["deleteComputedKey", 0],
    ["lateFieldsByName", 0],
    ["namesOnArrays", 0],
    ["shortenAndPush", 0],
    ["elementsOfLiteral", 0],
    ["tableThatIsFilledAndRead", 0],
    ["namespaceObject", 0],
    ["prototypeOfArrow", 0],
    ["restrictedElements", 0],
    ["detach", 1],
  ])("%s stops the other threads %d times", async (name, stops) => {
    expect(await runAndCountStops(executable, name)).toEqual({
      stdout: name + "\n",
      error: undefined,
      stops,
      exitCode: 0,
    });
  });
});

test.concurrent.each([
  [
    "undefined and null in shared fields of declared types",
    `class Box { size: number = 1; label: string = "a"; next: Box = this; }
     const lies: any[] = JSON.parse("[null]");
     let box = new Box();
     function work() {
       for (let i = 0; i < 2000; i++) {
         const mine = (box = new Box());
         mine.size = mine.label = mine.next = lies[i & 1];
         if (mine.label !== lies[i & 1] || ![1, 0, NaN].includes(box.size * 1)) throw new Error("wrong value");
       }
     }`,
  ],
  [
    "a value of another type in a shared field of a declared type",
    `class Box { value: unknown[] | null = null; }
     const G = globalThis as any;
     G.rings = [];
     G.lies = JSON.parse('[1, 0.5, "text", {}]');
     function work() {
       const ring: any[] = new Array(64).fill(null);
       G.rings.push(ring);
       for (let i = 0; i < 2000; i++) {
         ring[i & 63] = new Box();
         ring[i & 63].value = G.lies[i & 3];
         if (ring[i & 63].value !== G.lies[i & 3]) throw new Error("wrong value");
       }
     }`,
  ],
  [
    "a change to an own object whose like are only read by other threads",
    `class Point { x?: number = 1; y: number = 2; }
     const origin = new Point();
     function work() {
       for (let i = 0; i < 2000; i++) {
         const mine = new Point();
         delete mine.x;
         Object.defineProperty(mine, "y", { enumerable: false });
         if (Object.keys(mine).length || mine.y !== origin.y) throw new Error("wrong value");
       }
     }`,
  ],
  [
    "Object.freeze under another name",
    `var O: any = Object;
     let state = { count: 0 };
     function work() {
       for (let i = 0; i < 2000; i++) {
         const mine = (state = { count: i });
         mine.count++;
         if (!Object.isFrozen(O.freeze(mine)) || state.count < 0) throw new Error("wrong value");
       }
     }`,
  ],
])(
  "no thread is stopped for %s",
  async (_, source) => {
    using dir = tempDir("threads-compiled-libraries", {
      "main.ts": `${source}
      for (const thread of [new Thread(work), new Thread(work)]) thread.join();
      console.log("done");`,
    });
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run([bunExe(), "compile", join(String(dir), "main.ts"), "--outfile", executable])).toMatchObject({
      exitCode: 0,
    });
    expect(await runAndCountStops(executable)).toEqual({ stdout: "done\n", error: undefined, stops: 0, exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "extensions grow while other threads use them",
  async () => {
    using dir = tempDir("threads-compiled-libraries", {});
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    const fixture = join(import.meta.dir, "compiled-libraries-extensions-fixture.js");
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
    expect(await run([executable])).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent.each([
  "deleteByNameAndStore",
  "deleteByNameAndRead",
  "deleteByKeyAndStore",
  "deleteByKeyAndRead",
  "freezeLiteral",
  "freezeSubclass",
  "preventExtensions",
])(
  "%s is one step for threads that it does not stop",
  async name => {
    using dir = tempDir("threads-compiled-libraries", {});
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    const fixture = join(import.meta.dir, "compiled-reshaping-fixture.js");
    expect(await run([bunExe(), "compile", `--define=CASE="${name}"`, fixture, "--outfile", executable])).toMatchObject(
      { exitCode: 0 },
    );
    expect(await runAndCountStops(executable)).toEqual({
      stdout: "broken: 0\n",
      error: undefined,
      stops: 0,
      exitCode: 0,
    });
  },
  120_000,
);

// One at a time, since the races need the cores.
test.each([
  "a value becomes a getter",
  "a getter becomes a value",
  "an inherited value stays hidden",
  "an inherited setter stays hidden",
  "the key is computed",
  "a getter is hidden on the main thread",
  "a constructor function hides a symbol",
  "the getter of a literal replaces what it has spread",
  "no addition is lost",
  "no store follows the definition",
  "an instance freezes itself",
])(
  "no thread is stopped: %s",
  async name => {
    using dir = tempDir("threads-compiled-libraries", {});
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    const fixture = join(import.meta.dir, "compiled-redefinition-fixture.js");
    expect(await run([bunExe(), "compile", `--define=CASE="${name}"`, fixture, "--outfile", executable])).toMatchObject(
      { exitCode: 0 },
    );
    expect(await runAndCountStops(executable, isASAN || isDebug ? "300" : "10000")).toEqual({
      stdout: "ok\n",
      error: undefined,
      stops: 0,
      exitCode: 0,
    });
  },
  120_000,
);

describe.each([
  ["as analyzed", []],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("only the first unexpected changes of a class stop the threads, %s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-libraries", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    const fixture = join(import.meta.dir, "compiled-unexpected-reshaping-fixture.js");
    expect(await run([bunExe(), "compile", ...flags, fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each([
    "a field that becomes a getter is always there",
    "a deleted field is read as its value or as absent",
    "a field that is stored while it is deleted is listed if it is there",
    "no store gets past the accessor that replaces a deleted field",
    "no store follows a definition",
    "no store follows a freeze",
    "no store is lost to a definition",
    "no addition is lost to a definition",
    "no addition follows a freeze",
  ])(
    "%s",
    async name => {
      const { stops, ...result } = await runAndCountStops(executable, name, isASAN || isDebug ? "6000" : "30000");
      expect(result).toEqual({ stdout: "ok\n", error: undefined, exitCode: 0 });
      expect(stops).toBeWithin(1, 5000);
    },
    120_000,
  );
});

// Under names that the compiler knows, the guards of the class answer and nothing looks at the prototype.
test.each([
  ["unknown", `JSON.parse('["m", "g", "s"]')`, 10],
  ["known", `["m", "g", "s"]`, 0],
])(
  "only a redefinition that replaces more than a value of a prototype stops the threads that use it, %s names",
  async (_, names, getter) => {
    using dir = tempDir("threads-compiled-prototypes", {
      "main.js": `
      class B { m() {} get g() { return 1; } static s() {} static t() {} }
      class C extends B {}
      const o = new C();
      const define = (object, name, descriptor) => Object.defineProperty(object, name, descriptor);
      const newGetter = value => ({ get: () => value, configurable: true });
      define(globalThis, "context", newGetter(0));
      const state = { step: 0 };
      const thread = new Thread(() => {
        for (let i = 0; i < 100; i++) for (const name of ${names}) state.last = [o[name], C[name], globalThis.context, typeof window];
        Atomics.store(state, "step", 1);
        Atomics.wait(state, "step", 1);
        return o.g;
      });
      while (!Atomics.load(state, "step")) await new Promise(setImmediate);
      const change = {
        assign: i => (B.prototype.m = () => i),
        define: i => define(B.prototype, "m", { value: () => i, writable: true, enumerable: false }),
        sameGetter: () => define(B.prototype, "g", Object.getOwnPropertyDescriptor(B.prototype, "g")),
        freeze: () => Object.freeze(B),
        global: i => define(globalThis, "context", newGetter(i)),
        getter: i => define(B.prototype, "g", newGetter(i)),
      }[process.argv[2]];
      for (let i = 0; i < 10; i++) change(i);
      Atomics.store(state, "step", 2);
      Atomics.notify(state, "step");
      if (thread.join() !== (process.argv[2] === "getter" ? 9 : 1)) console.log("the thread has an old getter");`,
    });
    const executable = join(String(dir), isWindows ? "main.exe" : "main");
    const source = join(String(dir), "main.js");
    expect(await run([bunExe(), "compile", source, "--outfile", executable])).toMatchObject({ exitCode: 0 });
    const expected = Object.entries({ assign: 0, define: 0, sameGetter: 0, freeze: 0, global: 0, getter });
    expect(await Promise.all(expected.map(async ([name]) => [name, await runAndCountStops(executable, name)]))).toEqual(
      expected.map(([name, stops]) => [name, { stdout: "", error: undefined, stops, exitCode: 0 }]),
    );
  },
  120_000,
);
