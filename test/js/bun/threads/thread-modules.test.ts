import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const script = join(import.meta.dir, "../../../../scripts/thread-modules.ts");

const modules = {
  "main.mjs": `import "./setup.cjs"; await import("./cases.mjs");`,
  "setup.cjs": `
    module.exports = {};
    const lock = new Lock();
    globalThis.runs = {};
    globalThis.ran = name => lock.hold(() => (runs[name] = (runs[name] ?? 0) + 1));
    globalThis.onThread = (fn, ...args) => new Thread(fn, ...args).join();
    globalThis.onFour = fn => Array.from({ length: 4 }, (_, i) => new Thread(fn, i)).map(thread => thread.join());
    const count = [0];
    globalThis.arrive = () => { Atomics.add(count, 0, 1); Atomics.notify(count, 0); };
    globalThis.until = wanted => { for (let seen; (seen = Atomics.load(count, 0)) < wanted; ) Atomics.wait(count, 0, seen); };`,
  "node_modules/lib/index.js": `
    exports.state = require("./state.js");
    exports.Node = class { state() { return exports.state; } };
    exports.lazy = () => require("./lazy.js").state;
    exports.lazyImport = async () => (await import("./lazy.js")).state;
    exports.slow = () => require("./slow.js").value;
    exports.left = () => require("./left.js");
    exports.right = () => require("./right.js");
    exports.start = () => new Thread(() => require("./state.js")).join();`,
  "node_modules/lib/state.js": `module.exports = { copy: ran("lib") };`,
  "node_modules/lib/lazy.js": `exports.state = require("./state.js");`,
  "node_modules/lib/slow.js": `ran("slow"); until(4); for (let i = 0; i < 20000; i++) ran("busy"); exports.value = 1;`,
  "node_modules/lib/left.js": `ran("left"); arrive(); until(2); exports.other = require("./right.js");`,
  "node_modules/lib/right.js": `ran("right"); arrive(); until(2); exports.other = require("./left.js");`,
  "node_modules/pool/index.js": `exports.run = tasks => new Thread(() => tasks.map(task => task())).join();`,
  // The bundler turns a require() of this name into an import.
  "node_modules/react/package.json": `{ "name": "react", "version": "19.0.0" }`,
  "node_modules/react/index.js": `exports.copy = ran("react");`,
  "state.mjs": `export const lock = new Lock(); export let count = 0; export const add = () => ++count;`,
  "job.mjs": `
    import events from "node:events";
    export { events };
    export { lock } from "./state.mjs";
    export function load() { return require("lib").state; }`,
  "helper.cjs": `const lib = require("lib"); exports.top = () => lib.state; exports.getDb = () => require("./db.cjs");`,
  "db.cjs": `exports.copy = ran("db");`,
  "awaits.mjs": `await new Promise(resolve => setImmediate(resolve)); export const copy = ran("awaits");`,
  "meets.cjs": `arrive(); until(4); exports.value = 1;`,
  "throws.cjs": `if (ran("throws") === 1) throw new Error("first"); exports.value = 1;`,
  "starts.cjs": `exports.value = 1; exports.seen = new Thread(() => require("./starts.cjs").value).join();`,
  "data.json": `{ "list": [] }`,
};

const cases: [name: string, body: string, expected: unknown][] = [
  ["a captured import is shared", `return [onThread(() => lib.state) === lib.state, runs.lib];`, [true, 1]],
  ["a captured top-level require() is shared", `return [onThread(helper.top) === lib.state, runs.lib];`, [true, 1]],
  ["each Thread gets a copy", `return onFour(() => require("lib").state.copy).sort();`, [2, 3, 4, 5]],
  [
    "a later Thread gets a fresh copy",
    `return [0, 1, 2].map(() => new Thread(() => require("lib").state.copy).join());`,
    [2, 3, 4],
  ],
  [
    "require() and import() have one registry",
    `return onThread(async () => [require("lib").state.copy, (await import("lib")).state.copy, require("lib/state.js").copy]);`,
    [2, 2, 2],
  ],
  [
    "a named function copies only on a Thread",
    `function work() { return require("lib").state.copy; } return [work(), onThread(work), work()];`,
    [1, 2, 1],
  ],
  ["an imported function copies", `return [onThread(job.load).copy, job.load().copy];`, [2, 1]],
  [
    "the tasks of a pool share their Thread's copy",
    `return pool.run([() => require("lib").state.copy, () => require("lib").state.copy]);`,
    [2, 2],
  ],
  [
    "a Thread that another joins has its own copy",
    `return onThread(() => [job.load().copy, onThread(job.load).copy, job.load().copy]);`,
    [2, 3, 2],
  ],
  [
    "a shared package's lazy load stays shared",
    `return [onThread(lib.lazy).copy, (await onThread(lib.lazyImport)).copy, runs.lib];`,
    [1, 1, 1],
  ],
  ["a helper's lazy load copies", `return [helper.getDb().copy, onThread(helper.getDb).copy];`, [1, 2]],
  [
    "a copy's lazy load stays in its graph",
    `const copy = onThread(() => require("lib"));
     return [copy.lazy().copy, onThread(copy.lazy).copy, (await copy.lazyImport()).copy, runs.lib];`,
    [2, 2, 2, 2],
  ],
  [
    "a passed object keeps its copy",
    `const node = onThread(() => new (require("lib").Node)());
     return [node.state().copy, node instanceof lib.Node, onThread(it => it.state().copy, new lib.Node()), runs.lib];`,
    [2, false, 1, 2],
  ],
  [
    "dependencies are copied, and built-in modules are not",
    `const copy = onThread(() => require("./job.mjs")); return [copy.lock === job.lock, copy.events === job.events];`,
    [false, true],
  ],
  [
    "bindings are live",
    `return onFour(() => { const state = require("./state.mjs"); state.add(); return state.count; });`,
    [1, 1, 1, 1],
  ],
  ["data is copied", `return onFour(() => require("./data.json").list.push(0));`, [1, 1, 1, 1]],
  [
    "top-level await runs for each copy",
    `return (await Promise.all(onFour(async () => (await import("./awaits.mjs")).copy))).sort();`,
    [1, 2, 3, 4],
  ],
  [
    "a load is not merged with an import",
    `return [react.copy, onThread(() => require("react").copy), onThread(() => require("react").copy)];`,
    [1, 2, 3],
  ],
  [
    "a continuation loads for the thread that it runs on",
    `const { promise, resolve } = Promise.withResolvers();
     const result = (async () => { const before = job.load().copy; await promise; return [before, job.load().copy]; })();
     onThread(resolve);
     return result;`,
    [1, 2],
  ],
  [
    "a CommonJS module that throws runs again",
    `return onThread(() => { try { require("./throws.cjs"); } catch {} return [require("./throws.cjs").value, runs.throws]; });`,
    [1, 2],
  ],
  ["copies are evaluated at the same time", `return onFour(() => require("./meets.cjs").value);`, [1, 1, 1, 1]],
  [
    "threads that share a copy wait for its lazy load",
    `const copy = onThread(() => require("lib")); return [onFour(() => (arrive(), copy.slow())), runs.slow];`,
    [[1, 1, 1, 1], 1],
  ],
  [
    "threads enter a cycle of one copy from both ends",
    `const copy = onThread(() => require("lib"));
     const [left, right] = [new Thread(copy.left), new Thread(copy.right)].map(thread => thread.join());
     return [left.other === right, right.other === left, runs.left, runs.right];`,
    [true, true, 1, 1],
  ],
  [
    "a copy is collected, though its Thread is kept",
    `const threads = Array.from({ length: 50 }, () => new Thread(() => [new WeakRef(require("lib").state), new WeakRef(require("./state.mjs").lock)]));
     const references = threads.flatMap(thread => thread.join());
     const alive = () => references.filter(it => it.deref()).length;
     for (let i = 0; i < 20 && alive(); i++) { await new Promise(resolve => setImmediate(resolve)); Bun.gc(true); }
     return [alive(), threads.length];`,
    [0, 50],
  ],
  ["a Thread does not wait for the copy that started it", `return onThread(() => require("./starts.cjs").seen);`, 1],
  ["a package's own Thread gets no copy", `return lib.start().copy;`, 1],
  [
    "the Threads that a copy starts share that copy",
    `const copy = onThread(() => require("./job.mjs")); return onFour(() => copy.load().copy);`,
    [2, 2, 2, 2],
  ],
];

const topLevel = "a top level that has moved to a Thread loads the shared module";
const main = `
  import lib from "lib";
  import pool from "pool";
  import * as react from "react";
  import helper from "./helper.cjs";
  import * as job from "./job.mjs";
  const cases = { ${cases.map(([name, body]) => `async ${JSON.stringify(name)}() { ${body} }`).join(",\n")} };
  if (process.env.CASE === ${JSON.stringify(topLevel)}) {
    await new Promise(resolve => setImmediate(() => new Thread(resolve)));
    console.log(JSON.stringify([Thread.current.id !== 0, require("lib").state.copy, (await import("lib")).state.copy]));
  } else console.log(JSON.stringify(await cases[process.env.CASE]()));`;

let dir: ReturnType<typeof tempDir>;
beforeAll(() => void (dir = tempDir("thread-modules", { ...modules, "cases.mjs": main })));
afterAll(() => dir[Symbol.dispose]());

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, cwd: String(dir), env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

const program = isWindows ? "./program.exe" : "./program";
describe.each([
  ["interpreted", null, [bunExe(), "--useJSThreads", "main.mjs"]],
  ["bundled", ["--bundle", "--outfile=bundle.mjs"], [bunExe(), "--useJSThreads", "bundle.mjs"]],
  ["compiled", [`--outfile=${program}`], [program]],
])("%s", (_, build, cmd) => {
  beforeAll(async () => {
    if (build) expect(await run([bunExe(), script, "main.mjs", ...build])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  for (const [name, , expected] of [...cases, [topLevel, "", [true, 1, 1]] as const]) {
    test.concurrent(name, async () => {
      expect(await run(cmd, { CASE: name, BUN_FEATURE_FLAG_THREAD_MODULES: build ? "0" : "1" })).toEqual({
        stdout: JSON.stringify(expected),
        stderr: "",
        exitCode: 0,
      });
    });
  }
});

test("without the flag there is one graph", async () => {
  const env = { CASE: "each Thread gets a copy", BUN_FEATURE_FLAG_THREAD_MODULES: "0" };
  expect(await run([bunExe(), "--useJSThreads", "main.mjs"], env)).toEqual({
    stdout: "[1,1,1,1]",
    stderr: "",
    exitCode: 0,
  });
});
