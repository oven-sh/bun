// Runs alone: it judges by the memory that a program holds.
import { afterAll, describe, expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isWindows, tempDir } from "harness";
import { readFileSync, writeFileSync } from "node:fs";
import { release } from "node:os";
import { join } from "node:path";
import { isHardened } from "./hardened";
import { run } from "./harness/run";
import { beforeAll, testOneByOne as test } from "./supported";

const source = `
  import { heapStats } from "bun:jsc";
  import { existsSync, readdirSync, readFileSync, readlinkSync } from "node:fs";

  const MB = 1024 * 1024;
  const status = name => parseInt(readFileSync("/proc/self/status", "latin1").split(name + ":")[1]) / 1024;
  const item = i => ({ id: i, half: i / 2, name: "item" + (i % 64), list: [i, -i * 70000, undefined, null], empty: undefined });
  const items = count => Array.from({ length: count }, (_, i) => item(i));
  const recent = [];
  function churn(count) {
    for (let i = 0; i < count; i++) recent[i & 15] = item(i);
  }

  class Sparse {
    constructor(id) {
      this.id = id;
      ${Array.from({ length: 12 }, (_, i) => `this.field${i} = undefined;`).join(" ")}
    }
    describe() {
      return (this.description ??= "sparse " + this.id);
    }
  }

  const cases = {
    garbageBesideLiveData() {
      globalThis.kept = items(500_000);
      Bun.gc(true);
      const before = heapStats().heapCapacity;
      churn(3_000_000);
      return heapStats().heapCapacity / before;
    },
    garbageBehindLargeBuffer() {
      const before = process.memoryUsage.rss();
      globalThis.kept = new ArrayBuffer(128 * MB);
      churn(3_000_000);
      return (process.memoryUsage.rss() - before) / MB;
    },
    pagesOfExecutable() {
      const mappings = readFileSync("/proc/self/smaps", "utf8").split(process.execPath).slice(1);
      return mappings.reduce((sum, mapping) => sum + parseInt(mapping.split("Rss:")[1]), 0);
    },
    async releasesOnTimer() {
      const before = cases.pagesOfExecutable();
      const hasReleased = () => cases.pagesOfExecutable() < before * 0.9;
      const deadline = performance.now() + 2000;
      while (!hasReleased() && performance.now() < deadline) await Bun.sleep(10);
      return hasReleased();
    },
    async releasesOnTimerAfterWorker() {
      const started = new Int32Array(new SharedArrayBuffer(4));
      new Worker(new URL("./worker.js", import.meta.url)).postMessage(started);
      Atomics.wait(started, 0, 0);
      return cases.releasesOnTimer();
    },
    holdsUserfaultfd() {
      const paths = readdirSync("/proc/self/fd").map(name => "/proc/self/fd/" + name);
      return paths.some(path => existsSync(path) && readlinkSync(path).includes("userfaultfd"));
    },
    sparse() {
      const all = (globalThis.kept = Array.from({ length: 100_000 }, (_, i) => new Sparse(i)));
      all[1].field7 = all[1].describe();
      Bun.gc(true);
      return { size: heapStats().heapSize, printed: Bun.inspect(all.slice(0, 3)) };
    },
    async coldHeap() {
      const anon = status("RssAnon");
      const kept = items(500_000);
      Bun.gc(true);
      const { heapSize } = heapStats();
      const hasShrunk = () => status("RssAnon") < anon + heapSize / MB / 2;
      const deadline = performance.now() + 10_000;
      while (!hasShrunk() && performance.now() < deadline) await Bun.sleep(10);
      const shrank = hasShrunk();
      for (let i = 0; i < kept.length; i += 3) kept[i].list = item(i).list;
      Bun.gc(true);
      return { shrank, isIntact: kept.every((value, i) => Bun.deepEquals(value, item(i), true)) };
    },
  };
  console.log(JSON.stringify(await cases[process.argv[2]]()));
`;

const dir = tempDir("aot-memory-footprint", {
  "main.js": source,
  "worker.js": `self.onmessage = ({ data }) => { Atomics.store(data, 0, 1); Atomics.notify(data, 0); process.exit(); };`,
});
afterAll(() => dir[Symbol.dispose]());
const pathOf = (name: string) => join(String(dir), isWindows ? `${name}.exe` : name);

async function build(name: string, variables = {}, flags: string[] = []) {
  const command = [bunExe(), "compile", "main.js", ...flags, "--outfile", pathOf(name)];
  expect(await run(command, String(dir), { ...bunEnv, ...variables })).toMatchObject({ exitCode: 0 });
}

async function ask(question: string, variables = {}, name = "main") {
  const env = { ...bunEnv, BUN_OPTIONS: undefined, ...variables };
  const { stdout, stderr, exitCode } = await run([pathOf(name), question], String(dir), env);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return JSON.parse(stdout);
}

const isInstrumented = isASAN || isDebug;
const hasUserfaultfd =
  isLinux &&
  !isHardened &&
  Bun.semver.satisfies(/^\d+\.\d+\.\d+/.exec(release())![0], ">=6.10") &&
  /^Seccomp:\s*0$/m.test(readFileSync("/proc/self/status", "latin1")) &&
  (await Bun.file("/proc/sys/vm/unprivileged_userfaultfd").exists());

beforeAll(() => Promise.all([build("main"), build("sparse", { BUN_JSC_useAOTSparseInstanceFields: "1" })]));

test.skipIf(isInstrumented)("short-lived garbage does not get room in proportion to the live heap", async () => {
  // The growth factors give 3. What the pacer gives depends on the speed of the machine.
  expect(await ask("garbageBesideLiveData")).toBeLessThan(2.4);
});

test.skipIf(isInstrumented)("a heap size that is set by hand is kept to", async () => {
  expect(await ask("garbageBesideLiveData", { BUN_JSC_largeHeapSize: "300000000" })).toBeGreaterThan(2.5);
});

test.skipIf(isInstrumented || !isLinux)("a large buffer does not put off the next collection", async () => {
  expect(await ask("garbageBehindLargeBuffer")).toBeLessThan(100);
});

test.skipIf(!hasUserfaultfd)("--smol keeps fewer pages of the executable mapped", async () => {
  expect(await ask("pagesOfExecutable", { BUN_OPTIONS: "--smol" })).toBeLessThan(
    (await ask("pagesOfExecutable")) * 0.7,
  );
});

test.skipIf(!hasUserfaultfd && !(isLinux && isHardened))("--smol holds a userfaultfd unless hardened", async () => {
  await build("smol", {}, ["--compile-exec-argv=--smol"]);
  expect(await ask("holdsUserfaultfd", {}, "smol")).toBe(!isHardened);
});

test.skipIf(isInstrumented || !hasUserfaultfd)(
  "--smol unmaps what the start used, but not once a Worker has run",
  async () => {
    const variables = { BUN_OPTIONS: "--smol", BUN_GC_TIMER_INTERVAL: "200" };
    const answers = await Promise.all([
      ask("releasesOnTimer", variables),
      ask("releasesOnTimerAfterWorker", variables),
    ]);
    expect(answers).toEqual([true, false]);
  },
);

test("with useAOTSparseInstanceFields, a field takes no room until it has a value", async () => {
  const [plain, sparse] = await Promise.all([ask("sparse"), ask("sparse", {}, "sparse")]);
  expect(sparse.printed).toBe(plain.printed);
  expect(sparse.size).toBeLessThan(plain.size * 0.7);
});

test.skipIf(isInstrumented || !hasUserfaultfd)(
  "with blockCompressionDelayMS, a cold heap shrinks and reads back the same",
  async () => {
    expect(await ask("coldHeap", { BUN_JSC_blockCompressionDelayMS: "50" })).toEqual({ shrank: true, isIntact: true });
  },
);

describe("a layout profile", () => {
  const source = `
    import { heapStats } from "bun:jsc";

    // What comes out of here is nothing that the compiler knows.
    const box = JSON.parse("{}");
    const hide = value => ((box["k" + process.pid] = value), Object.values(box)[0]);

    class Item {
      constructor(id, parent) {
        this.id = hide(id);
        this.isEven = hide(id % 2 === 0);
        this.parent = hide(parent);
        this.name = hide("item");
        ${Array.from({ length: 8 }, (_, i) => `this.rare${i} = ${i < 2 ? "hide(undefined)" : "undefined"};`).join(" ")}
      }
    }
    function make(id, parent) {
      const item = hide(new Item(id, parent));
      item.late = id;
      item.owner = parent;
      if (id % 500 === 0) item.rare3 = item.note = "some";
      return item;
    }

    class Base {
      constructor(value) {
        this.value = hide(value);
      }
    }
    class Derived extends Base {}
    globalThis.base = hide(new Base(1));

    if (process.argv[2]) {
      const items = new Array(10_000).fill(null);
      Bun.gc(true);
      const before = heapStats().heapSize;
      for (let i = 0; i < items.length; i++) items[i] = process.argv[2] === "derived" ? hide(new Derived("text")) : make(i, items[0]);
      items[1][process.argv[3]] = process.argv[3];
      Bun.gc(true);
      Bun.gc(true);
      console.log((heapStats().heapSize - before) / items.length);
    } else {
      const items = [];
      for (const value of [0.5, -0, NaN, 2 ** 31, -(2 ** 31), 7, "text", true, null, undefined, 1n, [1], Symbol.iterator]) {
        const item = make(1, null);
        item.id = item.isEven = item.parent = item.late = item.owner = item.rare3 = item.note = value;
        const emptied = make(500, value);
        delete emptied.late;
        delete emptied.rare3;
        emptied.late = value;
        Object.defineProperty(emptied, "owner", { get: () => value });
        items.push(item, emptied, { ...item }, Object.freeze(make(2, value)));
      }
      Bun.gc(true);
      for (const item of items) console.log(Object.entries(item), "note" in item, item.id, item.late, item.owner);
    }
  `;

  const dir = tempDir("aot-layout-profile", {
    "main.js": source,
    "changed.js": source.replace("this.name =", "this.title ="),
    "made-up.layouts": "aot-order v1\nH random 1\n",
  });
  afterAll(() => dir[Symbol.dispose]());

  async function outputOf(cmd: string[], env = {}) {
    const { stdout, stderr, exitCode } = await run(cmd, String(dir), { ...bunEnv, ...env });
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return { stdout, stderr };
  }
  const executable = (name: string) => join(String(dir), isWindows ? `${name}.exe` : name);
  const build = async (name: string, flag: string, entry = "main.js") =>
    (await outputOf([bunExe(), "build", "--compile", "--aot", entry, flag, "--outfile", executable(name)])).stderr;
  const bytesPerItem = async (name: string, env = {}, kind = "items") =>
    parseFloat((await outputOf([executable(name), kind, "fromTheInput"], env)).stdout);
  async function expectToBehaveAsUncompiled(name: string) {
    const [actual, expected] = await Promise.all([outputOf([executable(name)]), outputOf([bunExe(), "main.js"])]);
    expect(actual.stdout).toBe(expected.stdout);
  }

  describe.skipIf(!isLinux || isHardened)("that is recorded", () => {
    let bytesWithoutProfile: number;
    beforeAll(async () => {
      await build("recording", "--aot-record-order");
      bytesWithoutProfile = await bytesPerItem("recording", { BUN_AOT_LAYOUT_OUT: "main.layouts" });
      expect(await build("packed", "--aot-order=main.layouts")).not.toContain("--aot-order");
    });

    test("makes objects smaller", async () => {
      expect(await bytesPerItem("packed")).toBeLessThan(bytesWithoutProfile / 2);
    });

    test("does not limit what they hold", () => expectToBehaveAsUncompiled("packed"));

    test("gives an inherited field room for what subclasses hold", async () => {
      const before = await bytesPerItem("recording", { BUN_AOT_LAYOUT_OUT: "derived.layouts" }, "derived");
      await build("derived", "--aot-order=derived.layouts");
      expect(await bytesPerItem("derived", {}, "derived")).toBeLessThan(before + 8);
    });

    test("has names of the program and nothing of its input", () => {
      const profile = readFileSync(join(String(dir), "main.layouts"), "latin1");
      expect(profile).toContain(" owner\n");
      expect(profile).not.toContain("fromTheInput");
    });

    test("is left out once the program has changed", async () => {
      expect(await build("changed", "--aot-order=main.layouts", "changed.js")).toContain("before this one changed");
      expect(await bytesPerItem("changed")).toBeGreaterThan(bytesWithoutProfile * 0.9);
    });

    test("may have lines that make no sense", async () => {
      const nonsense =
        "L 4294967295 9\nN 4 1 1 id\nL x y\n \nL\nL 0 999\nN 999 -1 x id\nN 2 9999 9999 owner\nN 8 1 1\n";
      const profile = readFileSync(join(String(dir), "main.layouts"), "latin1");
      writeFileSync(join(String(dir), "broken.layouts"), profile + nonsense);
      expect(await build("broken", "--aot-order=broken.layouts")).not.toContain("--aot-order");
      await expectToBehaveAsUncompiled("broken");
    });

    test("to a path that cannot be written is reported", async () => {
      const { stderr } = await outputOf([executable("recording")], { BUN_AOT_LAYOUT_OUT: "missing/main.layouts" });
      expect(stderr).toContain("BUN_AOT_LAYOUT_OUT: nothing is recorded: the file cannot be written");
    });
  });

  test("that is made up does not change what the program does", async () => {
    expect(await build("made-up", "--aot-order=made-up.layouts")).not.toContain("--aot-order");
    await expectToBehaveAsUncompiled("made-up");
  });
});

describe("Exact and Value", () => {
  const types = `import type { Exact, Value, int32 } from "bun";
    type Pos = Value<{ line: int32; column: int32 }>;
    type Item = Exact<{ name: string; loc: Value<{ start: Pos; end: Pos }>; range?: Value<[int32, int32]>; next?: Item }>;
    const make = (line: int32): Item => ({ name: "a", loc: { start: { line, column: 0 }, end: { line, column: 1 } } });\n`;

  async function compile(code: string) {
    using dir = tempDir("aot-exact", { "main.ts": types + code });
    const executable = join(String(dir), isWindows ? "main.exe" : "main");
    const command = [bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", executable];
    const { stderr, exitCode } = await run(command, String(dir), bunEnv);
    const lines = (types + code).split("\n");
    const said = [...stderr.matchAll(/^(?:error|warn): (TS\d+).*\n +at .*main\.ts:(\d+)/gm)];
    return {
      said: said.map(([, number, line]) => [number, lines[+line - 1]]),
      stdout: exitCode === 0 ? (await run([executable], String(dir), bunEnv)).stdout : null,
    };
  }

  test("an object and its values are one cell, and other types with its names have layouts of their own", async () => {
    const { said, stdout } = await compile(`
      import { heapStats } from "bun:jsc";
      const heapSize = () => (Bun.gc(true), heapStats().heapSize);
      function sizeOf(create: (i: int32) => unknown) {
        const all = new Array(10_000).fill(null);
        ((globalThis as any).kept ??= []).push(all);
        const before = heapSize();
        for (let i = 0; i < all.length; i++) all[i] = create(i | 0);
        return Math.round((heapSize() - before) / all.length / 16) * 16;
      }
      const items: Item[] = new Array(2).fill(null);
      items[1] = make(0);
      console.log(sizeOf(i => {
        items[0] = make(i);
        items[0].range = [i, 1];
        items[0].next = items[1];
        return items[0];
      }));
      console.log(sizeOf((i): Exact<{ x: string; y: Value<[number, number, number, number]> }> => ({ x: "a", y: [i, i, i, i] })));
      console.log(sizeOf((i): Exact<{ x: string; y: Pos }> => ({ x: "a", y: { line: i, column: i } })));
      function* marks(i: int32): Generator<Exact<{ from: Pos; to: Pos }>> { yield { from: { line: i, column: 0 }, to: { line: i, column: 1 } }; }
      console.log(sizeOf(i => marks(i).next().value));
      const behindProxy: Pos = new Proxy({ line: 1, column: 2 }, {});
      console.log(sizeOf((): Exact<{ from: Pos; to: Pos }> => ({ from: { ...behindProxy }, to: { ...behindProxy } })));
      console.log(sizeOf(i => ({ x: i + 0.5, y: i + 0.25 })));`);
    expect({ said, stdout }).toEqual({ said: [], stdout: "64\n64\n48\n48\n48\n48\n" });
  });

  test("the build refuses what would take more memory than they say", async () => {
    const refused = [
      ["TS100310", `const plain = { id: "a" }; const a: Exact<{ id: string }> = plain; console.log(a);`],
      ["TS100310", `class Made { id = "a" } const b: Exact<{ id: string }> = new Made(); console.log(b);`],
      [
        "TS100311",
        `const pass = <T extends Exact<{ id: string }>>(x: T) => x; console.log(pass({ id: "a", more: 1 }));`,
      ],
      ["TS100311", `const c: Exact<{ id: string }> = { ...{ id: "a", more: 1 } }; console.log(c);`],
      ["TS100312", `const d: Exact<{ id: string }> = { get id() { return "a"; } }; console.log(d);`],
      ["TS100312", `const e: Exact<{ [key: string]: true }> = { a: true }; console.log(e);`],
      ["TS100313", `const f: Exact<{ v: Value<{ text: string }> }> = { v: { text: "a" } }; console.log(f);`],
      ["TS100313", `const g: Exact<{ v: Value<{ x?: number }> }> = { v: {} }; console.log(g);`],
      ["TS100313", `const h: Exact<{ v: Pos | string }> = { v: "a" }; console.log(h);`],
      ["TS100313", `type Ring = Value<{ next: Ring }>; const i: Exact<{ v?: Ring }> = {}; console.log(i);`],
      ["TS100314", `const pos: Pos = { line: 1, column: 1 }; make(1).loc = { start: pos, end: pos };`],
      ["TS100314", `const j: Exact<{ v: Pos }> = { v: { column: 1, line: 1 } }; console.log(j);`],
      ["TS100314", `make(1).loc = { ...{ start: pos, end: pos } };`],
      ["TS100314", `make(1).loc = { start: { ...{ ...pos, more: 1 } }, end: { ...pos } };`],
      ["TS100314", `make(1).loc = { start: process.pid ? pos : { ...pos }, end: { ...pos } };`],
      [
        "TS100314",
        `const loose = { line: Math.random(), column: 1 }; make(1).loc = { start: { ...loose }, end: { ...pos } };`,
      ],
      ["TS100315", `console.log(make(1).loc);`],
      ["TS100315", `namespace Q { export const { line } = make(1).loc.start; } console.log(Q);`],
      ["TS100315", `console.log(make(1).loc.start === pos);`],
      ["TS100315", `console.log(make(1).range![process.pid & 1]);`],
      ["TS100315", `console.log({ ...make(1) });`],
      ["TS100315", `console.log({ ...make(1).loc });`],
      ["TS100315", `const { loc } = make(1); console.log(loc);`],
      ["TS100315", `console.log((({ name, ...rest }: Item) => rest)(make(1)));`],
      ["TS100315", `console.log({ ...(process.pid ? make(1) : make(2)) });`],
      ["TS100315", `let taken; ({ loc: taken } = make(1)); console.log(taken);`],
      ["TS100315", `[make(1).loc] = [{ start: pos, end: pos }];`],
      ["TS100315", `console.log((make(1).range ??= [1, 2]));`],
      ["TS100315", `const { loc: { start } } = make(1); console.log(start);`],
      ["TS100315", `const [, ...others] = make(1).range!; console.log(others);`],
      ["TS100315", `console.log((make(1).range = [1, 2]));`],
      ["TS100316", `const k: Exact<{ v: Pos }> = { v: { line: 1, column: 1 }, ...JSON.parse("{}") }; console.log(k);`],
    ];
    expect(await compile(refused.map(([, line]) => line).join("\n"))).toEqual({ said: refused, stdout: null });
  });

  // A `return` that appears while a loop runs resumes the generator in a body that is compiled apart.
  test("a generator creates them, also where it is resumed", async () => {
    const { said, stdout } = await compile(`
      type Token = Exact<{ text: string; id: int32; isLast: boolean; at: Value<{ line: int32; scale: number }> }>;
      function* tokens(limit: number): Generator<Token> {
        for (let i = 0; i < limit; i++) yield { text: "t", id: i | 0, isLast: true, at: { line: i | 2, scale: i } };
      }
      const all = [...tokens(2)];
      const generators = Object.getPrototypeOf(Object.getPrototypeOf((function* () {})())), { next } = generators;
      const hidden = {
        get value() {
          const resume = function (this: unknown) { all.push(next.call(this).value, next.call(this).value); return {}; };
          Object.setPrototypeOf(tokens.prototype, Object.assign(Object.create(generators), { ["RETURN".toLowerCase()]: resume }));
          return 1;
        },
      };
      function first() { for (const token of tokens(4)) if (hidden.value) return token.at.line; }
      console.log(first() + " " + first(), all.map(token => token.at.scale).join(), JSON.stringify(all[3]));`);
    expect({ said, stdout }).toEqual({
      said: [],
      stdout: `2 2 0,1,1,2,1,2 {"text":"t","id":2,"isLast":true,"at":{"line":2,"scale":2}}\n`,
    });
  });

  test("coverage counts the arms of a store", async () => {
    using dir = tempDir("aot-exact-coverage", {
      "item.ts": `${types}export function store(isFirst: boolean) {
        const item = make(1);
        item.range = isFirst
          ? [
              1, 2,
            ]
          : undefined;
        item.range ??= [
          3, 4,
        ];
        return item.range[0];
      }`,
      "item.test.ts": `import { expect, test } from "bun:test";
        import { store } from "./item";
        test("both", () => expect([store(true), store(false)]).toEqual([1, 3]));`,
    });
    const { stderr, exitCode } = await run([bunExe(), "test", "--aot", "--coverage"], String(dir), bunEnv);
    expect(stderr.match(/^ *item\.ts *\|.*/m)?.[0].replaceAll(" ", "")).toBe("item.ts|100.00|100.00|");
    expect(exitCode).toBe(0);
  });

  test("an int32 in a value has to be proven", async () => {
    const line = `make(1).range = [Math.random(), 1];`;
    expect(await compile(line)).toEqual({ said: [["TS100031", line]], stdout: null });
  });

  test("the build warns of an Exact type that it can't lay out", async () => {
    const [type, value] = ["number", "2"].map(leaf => `[${Array(63).fill(leaf)}]`);
    const line = `const large: Exact<{ a: Value<${type}>; b: Value<${type}> }> = { a: ${value}, b: ${value} };`;
    expect(await compile(`${line}\n(globalThis as any).large = large; console.log(large.b[62]);`)).toEqual({
      said: [["TS100058", line]],
      stdout: "2\n",
    });
  });
});
