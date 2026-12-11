import { afterAll, beforeAll, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const helpers = /* js */ `
  const runs = (exports.runs = {});
  const lock = new Lock();
  exports.ran = name => lock.hold(() => { runs[name] = (runs[name] ?? 0) + 1; });

  const counters = new Map();
  const counter = name => lock.hold(() => counters.getOrInsert(name, new Int32Array(new SharedArrayBuffer(4))));
  const signal = (exports.signal = name => {
    Atomics.add(counter(name), 0, 1);
    Atomics.notify(counter(name), 0);
  });
  exports.until = (name, count = 1) => {
    const it = counter(name);
    for (let seen; (seen = Atomics.load(it, 0)) < count; ) Atomics.wait(it, 0, seen);
  };

  // A module that calls until("all", 4) is still being evaluated when the last thread asks for it.
  exports.inParallel = fn => Array.from({ length: 4 }, (_, i) => new Thread(() => (signal("all"), fn(i)))).map(thread => thread.join());
  exports.outcome = fn => { try { return fn(); } catch (error) { return error.name; } };
`;

const four = <T>(value: T) => [value, value, value, value];

/** The default export of main.mjs is compared. Every file has the helpers. */
const cases: [name: string, files: Record<string, string>, expected: unknown][] = [
  [
    "a CommonJS module is evaluated once",
    {
      "main.mjs": `
        const loaded = await Promise.all(inParallel(async i => (i & 1 ? require("./lib.cjs") : await import("./lib.cjs")).value));
        export default [loaded, runs];`,
      "lib.cjs": `ran("lib"); until("all", 4); exports.value = 1;`,
    },
    [four(1), { lib: 1 }],
  ],
  [
    "an ES module is evaluated once",
    {
      "main.mjs": `
        const loaded = await Promise.all(inParallel(async i => (i & 1 ? require("./lib.mjs") : await import("./lib.mjs")).value));
        export default [loaded, runs];`,
      "lib.mjs": `import { one } from "./dep.mjs"; ran("lib"); export const value = one + 1;`,
      "dep.mjs": `ran("dep"); until("all", 4); export const one = Object.keys(runs).length;`,
    },
    [four(2), { dep: 1, lib: 1 }],
  ],
  [
    "a built-in module is evaluated once",
    {
      "main.mjs": `export default new Set(inParallel(() => (until("all", 4), require("node:querystring").parse))).size;`,
    },
    1,
  ],
  [
    "a module with top-level await is evaluated once",
    {
      "main.mjs": `
        const load = async () => { const self = Thread.current; return (await import("./lib.mjs")).value + (self === Thread.current); };
        export default [await Promise.all(inParallel(load)), runs];`,
      "lib.mjs": `ran("lib"); until("all", 4); await new Promise(setImmediate); export const value = 1;`,
    },
    [four(2), { lib: 1 }],
  ],
  [
    "every thread gets the same error",
    {
      "main.mjs": `export default [...new Set(await Promise.all(inParallel(() => import("./lib.mjs").catch(error => error))))].map(String);`,
      "lib.mjs": `until("all", 4); throw new RangeError("once");`,
    },
    ["RangeError: once"],
  ],
  [
    "two threads enter a cycle from both ends",
    {
      "main.mjs": `
        const threads = [() => require("./a.cjs").other(), () => require("./b.cjs").other()].map(fn => new Thread(fn));
        export default threads.map(thread => thread.join());`,
      "a.cjs": `signal("in"); until("in", 2); const other = require("./b.cjs"); exports.name = "a"; exports.other = () => other.name;`,
      "b.cjs": `signal("in"); until("in", 2); const other = require("./a.cjs"); exports.name = "b"; exports.other = () => other.name;`,
    },
    ["b", "a"],
  ],
  [
    "modules end in another order than they began",
    {
      "main.mjs": `
        const first = new Thread(() => outcome(() => require("./first.cjs")));
        const second = new Thread(() => (until("first"), require("./second.mjs").value));
        export default [first.join(), (signal("first has ended"), second.join()), require("./second.mjs").value];`,
      "first.cjs": `signal("first"); until("second"); throw new RangeError();`,
      "second.mjs": `signal("second"); until("first has ended"); export const value = 2;`,
    },
    ["RangeError", 2, 2],
  ],
  ...["", "await new Promise(setImmediate);"].map((before): (typeof cases)[number] => [
    `a thread sees the module that started it as a cyclic import does${before && ", after an await"}`,
    {
      "main.mjs": `
        import "./starter.mjs";
        export default await (await import("./starter.mjs")).seen;`,
      "starter.mjs": `
        export const early = { value: 1 };
        ${before}
        export const seen = new Thread(async () => {
          const self = await import("./starter.mjs");
          return [...(await import("./worker.mjs")).seen, outcome(() => self.late.value)];
        }).join();
        export const late = { value: 2 };
        export class Late { static of = late.value; }
        export function readLate() { return late.value; }`,
      "worker.mjs": `
        import { early, late, Late, readLate } from "./starter.mjs";
        export const seen = [early.value, outcome(() => late.value), outcome(() => new Late()), outcome(readLate)];`,
    },
    [1, ...four("ReferenceError")],
  ]),
];

let dir: ReturnType<typeof tempDir>;
let executable: string;

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

beforeAll(async () => {
  const names = "{ runs, ran, signal, until, inParallel, outcome }";
  const loads = cases.map(([name], index) => `${JSON.stringify(name)}: () => import("./${index}/main.mjs")`);
  const files: Record<string, string> = {
    "helpers.cjs": helpers,
    "main.mjs": `({ ${loads} })[process.argv[2]]().then(module => console.log(JSON.stringify(module.default)));`,
  };
  for (const [index, [, own]] of cases.entries()) {
    for (const [name, text] of Object.entries(own)) {
      files[`${index}/${name}`] = name.endsWith(".cjs")
        ? `const ${names} = require("../helpers.cjs"); ${text}`
        : `import ${names} from "../helpers.cjs"; ${text}`;
    }
  }
  dir = tempDir("threads-compiled-modules", files);
  executable = join(String(dir), isWindows ? "program.exe" : "program");
  expect(await run(bunExe(), "compile", "main.mjs", "--outfile", executable)).toMatchObject({ exitCode: 0 });
}, 120_000);

afterAll(() => dir[Symbol.dispose]());

test.concurrent.each(cases)("%s", async (name, _, expected) => {
  expect(await run(executable, name)).toEqual({ stdout: JSON.stringify(expected), stderr: "", exitCode: 0 });
});

test.concurrent(
  "threads wait for the factory of a mock, in each realm of a test run",
  async () => {
    const testFile = (factory: string) => `
      import { expect, mock, test } from "bun:test";
      import { inParallel, until } from "./helpers.cjs";
      mock.module("./mocked.mjs", ${factory});
      test("mock", async () => {
        expect(await Promise.all(inParallel(async () => (await import("./above.mjs")).seen))).toEqual(Array(4).fill("mock"));
      });`;
    using tests = tempDir("threads-compiled-mocks", {
      "helpers.cjs": helpers,
      "mocked.mjs": `export const value = "real";`,
      "above.mjs": `import { value } from "./mocked.mjs"; export const seen = value;`,
      "sync.test.js": testFile(`() => (until("all", 4), { value: "mock" })`),
      "async.test.js": testFile(`async () => (until("all", 4), await new Promise(setImmediate), { value: "mock" })`),
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--isolate")).toMatchObject({
      stderr: expect.stringContaining(" 2 pass"),
      exitCode: 0,
    });
  },
  120_000,
);
