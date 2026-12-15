import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "compiled-list-loops-fixture.js");

const preemptedOnOneVM = {
  ON_THREAD: "1",
  BUN_JSC_jsThreadCarriers: "1",
  BUN_JSC_jsThreadSpareCarriers: "0",
  BUN_JSC_jsThreadTimeSlice: "50",
  BUN_JSC_useJSThreadInlineJoin: "0",
};

const run = (...cmd: string[]) => runWith({}, ...cmd);

async function runWith(env: Record<string, string>, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.each([
  ["as analyzed", []],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("%s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-list-loops", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test("gives the answers of the interpreter", async () => {
    const [compiled, interpreted] = await Promise.all([
      run(executable, "answers"),
      run(bunExe(), "--useJSThreads", fixture, "answers"),
    ]);
    expect(interpreted).toEqual({ stdout: expect.stringContaining("answers"), stderr: "", exitCode: 0 });
    expect(compiled).toEqual(interpreted);
  });

  test.each([
    "storesToDoublesAreKept",
    "pushesAreKept",
    "readBehindLengthFindsOnlyElements",
    "readOfOwnerFindsOnlyElements",
    "callbacksGetOnlyElements",
    "loopOverPropertiesLosesNoStore",
    "unrolledLoopOverPropertiesSeesGrowth",
    "unrolledLoopOverPropertiesSeesOtherKind",
    "lookupInPauseWaitsForWriter",
    "loopSeesOtherProperty",
    "loopSeesOtherFactor",
    "copiesHoldOnlyElements",
    "publishedLiteralLosesNoStore",
    "storeIsNeverTakenBack",
    "sortOfTextsLosesNoElement",
    "sortOfNumbersStoresOnlyElements",
    "sealingHidesNoElement",
    "unshiftsLoseNoElement",
  ])("%s", async name => {
    const [parallel, preempted] = await Promise.all([
      run(executable, name),
      runWith(preemptedOnOneVM, executable, name),
    ]);
    const passed = { stdout: name + "\n", stderr: "", exitCode: 0 };
    expect({ parallel, preempted }).toEqual({ parallel: passed, preempted: passed });
  });
});

test("a loop keeps the stores that it has made before it throws", async () => {
  const reads = [
    "weightOf(item)",
    "twice(item)",
    "ask(item)",
    "lengthOf(text)",
    "late",
    "lateItem.weight",
    "Late.weight",
  ];
  const loopWith = (read: string, first: number) => `(() => {
    class Item { weight = 2; get() { return this.weight; } }
    function weightOf(item) { return item.weight; }
    function twice(item) { return 2 * weightOf(item); }
    function ask(item) { return item.get(); }
    function lengthOf(text) { return text.length; }
    function step(a, b, count, at, item, text) {
      for (let i = 0; i < count; i++) {
        let weight = 1;
        a[i] += 1;
        if (i === at) weight = ${read};
        b[i] += weight;
      }
    }
    function make(count) {
      const list = [];
      for (let i = 0; i < count; i++) list.push(i + ${first});
      return list;
    }
    function run() {
      const seen = new Set();
      for (let round = 0; round < 40; round++) {
        const a = make(4), b = make(4), at = round & 1 ? 2 : -1;
        const thread = new Thread(() => { if (process.argv.length > 9) a[0] = b[0] = ${first}; });
        try {
          step(a, b, a.length, at, at < 0 ? new Item() : null, at < 0 ? "ab" : null);
        } catch {
          seen.add([a, b].map(list => list.map((x, i) => x - i - ${first}).join("")).join());
        }
        thread.join();
      }
      console.log(...seen);
    }
    run();
    const late = process.argv.length > 9 ? 2 : 3, lateItem = new Item();
    class Late { static weight = 3; }
    if (process.argv.length > 9) run();
  })();`;
  const loops = reads.flatMap(read => [loopWith(read, 0), loopWith(read, 0.5)]);
  using dir = tempDir("threads-loop-throws", { "main.mjs": loops.join("\n") });
  const executable = join(String(dir), isWindows ? "program.exe" : "program");
  expect(await run(bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", executable)).toMatchObject({
    exitCode: 0,
  });
  expect(await run(executable)).toEqual({ stdout: "1110,1100\n".repeat(loops.length), stderr: "", exitCode: 0 });
}, 120_000);

test("the code for reads that may be of one element does not grow with the number of their pairs", async () => {
  async function sizeWith(numberOfTerms: number) {
    const terms = Array.from({ length: numberOfTerms }, (_, k) => `sum += x[${k}] * y[at + ${k}] * word[i];`);
    using dir = tempDir("threads-many-aliases", {
      "main.ts": `
        const word = new Int32Array(new SharedArrayBuffer(4096)), list: number[] = [];
        for (let i = 0; i < 1000; i++) list.push(0.5);
        function kernel(x: number[], y: number[], count: number, at: number) {
          let sum = 0;
          for (let i = 0; i < count; i++) { ${terms.join(" ")} }
          return sum;
        }
        const thread = new Thread(() => { if (word[1000]) list[word[0]] = 1; });
        word[1] = 1;
        let sum = 0;
        for (let round = 0; round < 100; round++) sum += kernel(list, [list, list][word[0]], 20 + (word[0] & 1), word[1] & 7);
        console.log(sum);
        thread.join();
        export {};`,
    });
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run(bunExe(), "compile", join(String(dir), "main.ts"), "--outfile", executable)).toMatchObject({
      exitCode: 0,
    });
    expect(await run(executable)).toEqual({ stdout: `${25 * numberOfTerms}\n`, stderr: "", exitCode: 0 });
    return Bun.file(executable).size;
  }
  const [few, many] = await Promise.all([sizeWith(2), sizeWith(300)]);
  expect(many - few).toBeLessThan(2_000_000);
}, 120_000);

describe("a preempted loop", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-preempted-loops", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    const source = join(import.meta.dir, "compiled-preempted-loops-fixture.js");
    expect(await run(bunExe(), "compile", source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  const env = { ...preemptedOnOneVM, BUN_JSC_jsThreadTimeSlice: "200", BUN_JSC_logJSThreadScheduler: "1" };

  // One at a time: for each preemption the monitor needs a core.
  test.each(["growth", "shrinking", "kind", "hole", "resize", "detach", "own length", "stores"])(
    "stays in its typed copy until another Thread of the VM changes what it reads: %s",
    async name => {
      const { stdout, stderr, exitCode } = await runWith(env, executable, name);
      expect(stdout).toBe("ok\n");
      expect(Number(/(\d+) bursts resumed/.exec(stderr)?.[1])).toBeGreaterThan(10);
      expect(exitCode).toBe(0);
    },
  );

  test("does not make the owner of its list lock for later stores", async () => {
    const { stdout, stderr, exitCode } = await runWith(env, executable, "later stores");
    expect(stdout).toBe("ok\n");
    expect(Number(/(\d+) locks by stubs/.exec(stderr)?.[1])).toBeLessThan(100_000);
    expect(exitCode).toBe(0);
  });
});

describe("the locks that stores to a long old list take", () => {
  // By chance alone, a list of this length takes 1.9 locks per element until it gets the tag that ends the locking.
  // If the draws of paysToRemember() or the sizes of vectors change, pick another length that takes more than 1.6.
  const length = 135_000;
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-old-lists", {
      "main.js": `
        const [where, name, ...words] = process.argv.slice(2);
        const length = ${length};
        const first = new Array(length).fill("old"), second = new Array(length).fill("old");
        const rows = Array.from({ length: 4096 }, () => new Array(2).fill("old"));
        function store(list, count, withRows) {
          for (let i = 0; i < count; i++) {
            // The comparison is a call, so the loop does not hold the list.
            const word = words[i & 1] < words[2] ? "new" : "wrong";
            list[i % length] = word;
            if (withRows && i % 32 === 0) rows[(i >> 5) % rows.length][0] = word;
          }
        }
        function work() {
          for (let round = name === "collections" ? 4 : 1; round--; ) {
            Bun.gc(true);
            store(first, name === "collections" ? 0.4 * length : 3 * length, name === "short lists");
          }
          if (name === "two lists") store(second, 3 * length, false);
        }
        if (where === "its own thread") work();
        new Thread(() => where === "another thread" && work()).join();
        console.log(first[0]);`,
    });
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    const source = join(String(dir), "main.js");
    expect(await run(bunExe(), "compile", source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  const env = { BUN_JSC_logJSThreadScheduler: "1", BUN_JSC_useJSThreadInlineJoin: "0" };

  describe.each(["its own thread", "another thread"])("on %s", where => {
    test.concurrent.each([
      ["end once they have paid for the list", "one list", 0.5],
      ["end although short lists are locked in between", "short lists", 0.6],
      ["pay for one list only", "two lists", 1],
      ["do not add up over collections", "collections", 1.6],
    ])("%s", async (_, name, perElement) => {
      const result = await runWith(env, executable, where, name, "a", "b", "c");
      expect(result).toEqual({ stdout: "new\n", stderr: expect.stringContaining("locks by stubs"), exitCode: 0 });
      const locks = Number(/(\d+) locks by stubs/.exec(result.stderr)![1]);
      expect(locks / length).toBeWithin(perElement - 0.15, perElement + 0.15);
    });
  });
});

test("a call of a method that is assigned to a prototype is compiled once", async () => {
  const source = (calls: number) => `
    function Counter() {
      this.count = 0;
    }
    function install(step) {
      Counter.prototype.add = function (n) {
        return (this.count += n * step);
      };
    }
    install(2);
    install(1);
    Counter.prototype.addAll = function () {
      ${Array.from({ length: calls }, (_, i) => `if (this.count >= 0) this.add(${i + 1});`).join("\n")}
      return this.count;
    };
    globalThis.Counter = Counter;
    function count() {
      const counter = new Counter();
      for (let i = 0; i < 100; i++) counter.addAll();
      return counter.count;
    }
    console.log(new Thread(count).join());
  `;
  using dir = tempDir("threads-assigned-methods", { "1.js": source(1), "20.js": source(20) });
  const [few, many] = await Promise.all(
    [1, 20].map(async calls => {
      const executable = join(String(dir), `${calls}.exe`);
      const flags = ["--aot-testing=ShareEverything", "--outfile", executable];
      expect(await run(bunExe(), "compile", ...flags, join(String(dir), `${calls}.js`))).toMatchObject({ exitCode: 0 });
      expect(await run(executable)).toEqual({ stdout: `${50 * calls * (calls + 1)}\n`, stderr: "", exitCode: 0 });
      return Bun.file(executable).size;
    }),
  );
  expect(many - few).toBeLessThan(256 * 1024);
}, 120_000);

test("a loop behind a yield reads a property of an unknown object", async () => {
  using dir = tempDir("threads-loop-behind-yield", {
    "main.js": `
      async function* sums(options, list) {
        for (let round = 0; round < 2; round++) {
          yield round;
          let sum = 0;
          for (const element of list) sum += element * options.scale;
          yield sum;
        }
      }
      const options = new WeakRef([JSON.parse("{}")]).deref()[process.argv.length ? 0 : "x"];
      const list = (globalThis.list = Array.from({ length: 100_000 }, (_, i) => i & 7));
      const thread = new Thread(() => {
        list[0] = 0;
        options.scale = 2;
        return Array.fromAsync(sums(options, list));
      });
      console.log((await thread.asyncJoin()).join());`,
  });
  const executable = join(String(dir), "main.exe");
  const build = await run(bunExe(), "compile", join(String(dir), "main.js"), "--outfile", executable);
  expect(build).toMatchObject({ exitCode: 0 });
  expect(await run(executable)).toEqual({ stdout: "0,700000,1,700000\n", stderr: "", exitCode: 0 });
}, 120_000);

describe("a loop holds a shared list only if nothing in it may lock or leave", () => {
  const loops: [name: string, test: string, holds: boolean][] = [
    ["a test of a field", "x.a === 5", true],
    ["a test of the kind of a value", 'typeof (list[i] & 1 ? view : x) === "function"', true],
    ["a test for a field that may have no storage", '"p" in x', false],
    ["a comparison of long BigInts", "(list[i] & 1 ? big : 1) === other", false],
  ];
  const program = (test: string) => `
    const n = process.argv.length + 100000, zero = n >> 20, list = [], runsOtherLoop = process.argv[2] === "other";
    for (let i = 0; i < n; i++) list.push(i);
    function make(i) {
      const o = { a: i };
      if (i & 1) { ${Array.from({ length: 12 }, (_, n) => `o.p${n} = [i];`).join(" ")} o.p = undefined; }
      return o;
    }
    const long = i => (i & 1 ? 0.5 : BigInt(i) << 70n), objects = [make(0), make(1)];
    function count(list, x, view, big, other) {
      let turns = 0;
      if (runsOtherLoop) {
        for (let i = 0; i < n; i++) turns += list[i] >= 0 ? 1 : 0;
        return turns;
      }
      for (let i = 0; i < n; i++) {
        if (${test}) list[i] = 1;
        else turns += list[i] >= 0 ? 1 : 0;
      }
      return turns;
    }
    function work() {
      const end = Date.now() + 200, view = zero ? null : new Float64Array(4);
      do if (count(list, objects[zero], view, long(zero + 2), long(zero + 4)) !== n) return "wrong"; while (Date.now() < end);
      return "ok";
    }
    console.log([new Thread(work), new Thread(work)].map(thread => thread.join()).join());
    list.push(0);`;

  let dir: ReturnType<typeof tempDir>;
  const pathOf = (test: string, extension: string) => join(String(dir), Bun.hash(test) + extension);

  beforeAll(async () => {
    dir = tempDir("threads-held-lists", {});
    await Promise.all(
      loops.map(async ([, test]) => {
        await Bun.write(pathOf(test, ".mjs"), program(test));
        expect(await run(bunExe(), "compile", pathOf(test, ".mjs"), "--outfile", pathOf(test, ".exe"))).toMatchObject({
          exitCode: 0,
        });
      }),
    );
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  async function resumesBursts(test: string, which: string) {
    const env = { ...preemptedOnOneVM, BUN_JSC_jsThreadTimeSlice: "200", BUN_JSC_logJSThreadScheduler: "1" };
    const { stdout, stderr, exitCode } = await runWith(env, pathOf(test, ".exe"), which);
    expect({ stdout, exitCode }).toEqual({ stdout: "ok,ok\n", exitCode: 0 });
    return Number(/(\d+) bursts resumed/.exec(stderr)![1]) > 0;
  }

  // One at a time: for each preemption the monitor needs a core.
  test.each(loops)("%s", async (_, test, holds) => {
    expect(await resumesBursts(test, "tested")).toBe(holds);
    if (!holds) expect(await resumesBursts(test, "other")).toBe(true);
  });
});
