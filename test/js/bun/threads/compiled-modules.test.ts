import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { isHardened } from "../../../aot/hardened";
import { endOfCompiledTestRun } from "./compiled-test-run";
import { expectCompiledRaceToPrint } from "./schedules";

const helpers = /* js */ `
  const runs = (exports.runs = {});
  const lock = new Lock();
  exports.ran = name => lock.hold(() => { runs[name] = (runs[name] ?? 0) + 1; });

  const counters = new Map();
  const counter = name => lock.hold(() => counters.getOrInsert(name, [0]));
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
  // Nothing shows that a thread waits for a module. No result depends on whether it has got that far.
  exports.letOthersBlock = () => Bun.sleepSync(20);
  exports.outcome = fn => { try { return fn(); } catch (error) { return error.name; } };
`;

const four = <T>(value: T) => [value, value, value, value];
const cycle = isDebug || isASAN ? 200 : 3000;
// The time to compile it grows faster than its square.
const commonJSCycle = Math.min(cycle, 1000);
const many = Array.from({ length: 200 }, (_, index) => `lib${index}.cjs`);
const attempts = Array.from({ length: 48 }, (_, index) => index);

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
    "a CommonJS file keeps the namespace that a thread gets while a nested require() takes its exports again",
    {
      "main.mjs": `
        const loads = [${attempts.map(i => `[() => require("./outer${i}.mjs"), () => import("./lib${i}.cjs")]`)}];
        const counts = [];
        for (const [index, [requireOuter, importLib]] of loads.entries()) {
          const arrived = [0];
          globalThis.meet = () => {
            signal(index);
            until(index, 4);
            Atomics.add(arrived, 0, 1);
            for (const end = performance.now() + 10; Atomics.load(arrived, 0) < 4 && performance.now() < end; );
          };
          const threads = Array.from({ length: 3 }, () => new Thread(() => {
            meet();
            // No code of the program runs in the window, so the attempts start 0.25 to 50 microseconds into the require().
            for (const end = performance.now() + 1.12 ** index / 4000; performance.now() < end; );
            return importLib();
          }));
          requireOuter();
          counts.push(new Set(await Promise.all(threads.map(thread => thread.asyncJoin()))).add(await importLib()).size);
        }
        export default counts;`,
      ...Object.fromEntries(
        attempts.flatMap(i => [
          [`lib${i}.cjs`, `exports[["i", "d"].join("")] = 1;`],
          // With the third import, the nested require() hands the outer load to the loader.
          [
            `outer${i}.mjs`,
            `import "./lib${i}.cjs"; import "./nested${i}.cjs"; ${i & 1 ? `import "./inner${i}.mjs";` : ""}`,
          ],
          [`nested${i}.cjs`, `meet(); require("./inner${i}.mjs");`],
          [`inner${i}.mjs`, `export { id } from "./lib${i}.cjs";`],
        ]),
      ),
    },
    attempts.map(() => 1),
  ],
  [
    "a thread that waits for an unrelated module does not make one run early",
    {
      "main.mjs": `
        new Thread(() => require("./slow.cjs"));
        new Thread(() => (until("slow"), signal("asks"), require("./slow.cjs")));
        until("asks");
        letOthersBlock();
        export default await import("./app.mjs").then(app => app.port, String).finally(() => signal("done"));`,
      "slow.cjs": `signal("slow"); until("done");`,
      "app.mjs": `import "./boot.cjs"; export const port = config.port;`,
      "boot.cjs": `require("./wire.mjs");`,
      "wire.mjs": `import "./setup.cjs"; import "./app.mjs";`,
      "setup.cjs": `try { require("./app.mjs"); } catch {} globalThis.config = { port: 80 };`,
    },
    80,
  ],
  [
    "imports of a cycle that throws are rejected while another thread runs one of its files",
    {
      "main.mjs": `
        const thread = new Thread(() => (until("slow"), Promise.allSettled([import("./outer.mjs"), import("./member.mjs")])));
        await import("./slow.cjs");
        export default (await thread.asyncJoin()).map(result => result.reason.message);`,
      "outer.mjs": `import "./cycle.mjs";`,
      "cycle.mjs": `import "./member.mjs"; import "./throws.mjs";`,
      "member.mjs": `import "./cycle.mjs"; letOthersBlock();`,
      "throws.mjs": `import "./back.cjs"; import "./slow.cjs"; import "./member.mjs"; throw new Error("thrown");`,
      "back.cjs": `signal("back"); try { require("./member.mjs"); } catch {} throw new Error("thrown");`,
      "slow.cjs": `signal("slow"); until("back"); letOthersBlock();`,
    },
    ["thrown", "thrown"],
  ],
  [
    "a thread that waits for a file of a cycle does not make a module run early",
    {
      "main.mjs": `
        new Thread(() => (until("setup"), signal("asks"), require("./setup.cjs")));
        export default await import("./app.mjs").then(app => app.port, String);`,
      "app.mjs": `import "./boot.cjs"; export const port = config.port;`,
      "boot.cjs": `require("./wire.mjs");`,
      "wire.mjs": `import "./setup.cjs"; import "./app.mjs";`,
      "setup.cjs": `
        signal("setup"); until("asks"); letOthersBlock();
        try { require("./app.mjs"); } catch {}
        globalThis.config = { port: 80 };`,
    },
    80,
  ],
  [
    "threads first import an export of a built-in module that has a getter",
    {
      "main.mjs": `
        const loads = [${[0, 1, 2, 3].map(index => `() => require("./lib${index}.mjs")`)}];
        export default inParallel(i => (until("all", 4), loads[i]().names));`,
      ...Object.fromEntries(
        [0, 1, 2, 3].map(index => [
          `lib${index}.mjs`,
          `import { tmpdir } from "node:os";
          import { AssertionError } from "node:assert/strict";
          export const names = [tmpdir.name, AssertionError.name];`,
        ]),
      ),
    },
    four(["tmpdir", "AssertionError"]),
  ],
  [
    "threads that first read many namespaces at once get the exports of each",
    {
      "main.mjs": `
        const namespaces = await Promise.all([${many.map((_, index) => `import("./lib${index}.mjs")`)}]);
        const sites = [${many.map((_, index) => `namespace => namespace.value${index}`)}];
        const arrived = new Int32Array(namespaces.length);
        export default inParallel(() => sites.filter((read, index) => {
          until("all", 4);
          Atomics.add(arrived, index, 1);
          for (const end = performance.now() + 1; Atomics.load(arrived, index) < 4 && performance.now() < end; );
          for (let reads = 40; reads--; ) if (read(namespaces[index]) !== index) return true;
          return read(namespaces[index + 1] ?? {}) !== undefined;
        }).length);`,
      ...Object.fromEntries(many.map((_, index) => [`lib${index}.mjs`, `export const value${index} = ${index};`])),
    },
    four(0),
  ],
  [
    "an import from before the first Thread settles on the main thread",
    {
      "main.mjs": `await import("./waits.mjs"); export default Thread.current.id;`,
      "waits.mjs": `await new Promise(resolve => setImmediate(() => new Thread(resolve)));`,
    },
    0,
  ],
  [
    "a thread requires the ES module whose CommonJS import started it",
    {
      "main.mjs": `export default require("./lib.mjs").value;`,
      "lib.mjs": `import dep from "./dep.cjs"; export const value = dep.value;`,
      "dep.cjs": `new Thread(() => require("./lib.mjs")).join(); module.exports = { value: 42 };`,
    },
    42,
  ],
  [
    "a thread requires the ES module whose CommonJS import waits for it",
    {
      "main.mjs": `
        new Thread(() => (until("runs"), require("./lib.mjs"), signal("required")));
        export default require("./lib.mjs").value;`,
      "lib.mjs": `import dep from "./dep.cjs"; export const value = dep.value;`,
      "dep.cjs": `signal("runs"); until("required"); module.exports = { value: 42 };`,
    },
    42,
  ],
  [
    "an export that is added during a load is found after a thread has loaded a module",
    {
      "main.mjs": `new Thread(() => require("./other.cjs")).join(); export default require("./top.mjs").seen;`,
      "other.cjs": `exports.value = 1;`,
      "top.mjs": `import "./config.cjs"; export { seen } from "./setup.cjs";`,
      "config.cjs": `exports.value = 1;`,
      "setup.cjs": `require("./config.cjs").added = 2; exports.seen = require("./user.mjs").added;`,
      "user.mjs": `export { added } from "./config.cjs";`,
    },
    2,
  ],
  [
    "a thread requires another importer of a running file that requires its own importer",
    {
      "main.mjs": `
        const thread = new Thread(() => (until("runs"), signal("requires"), outcome(() => require("./a.mjs").value)));
        export default [outcome(() => require("./b.mjs").value), thread.join()];`,
      "a.mjs": `import "./c.cjs"; export const value = Date.now() && 1;`,
      "b.mjs": `import "./c.cjs"; export const value = Date.now() && 1;`,
      // Nothing tells when the thread has begun to wait.
      "c.cjs": `signal("runs"); until("requires"); Bun.sleepSync(20); require("./b.mjs");`,
    },
    [1, 1],
  ],
  [
    "a thread runs the files of a graph with a possible cycle as the main thread does",
    {
      "main.mjs": `export default (await new Thread(() => import("./root.mjs")).asyncJoin()).default;`,
      "root.mjs": `import deep from "./middle.mjs"; import setup from "./setup.cjs"; export default [deep.seen, setup.isReady];`,
      "middle.mjs": `export { default } from "./deep.cjs";`,
      "deep.cjs": `exports.seen = runs.setup; if (runs.never) require("./root.mjs");`,
      "setup.cjs": `ran("setup"); Promise.resolve().then(() => (exports.isReady = true));`,
    },
    [1, true],
  ],
  [
    "a thread does not begin a possible cycle with a file that is first neither by level nor by depth",
    {
      "main.mjs": `new Thread(() => require("./root.mjs")).join(); export default Object.keys(runs);`,
      "root.mjs": `import "./upper.mjs"; import { sep } from "node:path"; import "./near.cjs"; import "./back.cjs"; export { sep };`,
      "upper.mjs": `import "./lower.mjs"; import "./between.cjs";`,
      "lower.mjs": `import "./deep.cjs";`,
      "deep.cjs": `ran("deep");`,
      "between.cjs": `ran("between");`,
      "near.cjs": `ran("near");`,
      "back.cjs": `if (runs.never) require("./root.mjs");`,
    },
    ["deep", "between", "near"],
  ],
  [
    "a thread comes to a file of a possible cycle depth first",
    {
      "main.mjs": `new Thread(() => require("./root.mjs")).join(); export default Object.keys(runs);`,
      "root.mjs": `import "./middle.mjs"; import "./back.cjs";`,
      "middle.mjs": `import "./deep.cjs";`,
      "deep.cjs": `ran("deep");`,
      "back.cjs": `ran("back"); if (runs.never) require("./root.mjs");`,
    },
    ["deep", "back"],
  ],
  [
    "a module in a possible cycle joins a thread that imports it",
    {
      "main.mjs": `export default await (await import("./root.mjs")).seen;`,
      "root.mjs": `
        import "./file.cjs";
        export const early = 1, seen = new Thread(async () => (await import("./root.mjs")).early).join();`,
      "file.cjs": `if (runs.never) require("./root.mjs");`,
    },
    1,
  ],
  [
    "a thread's imports of a possible cycle settle in turn when a body runs the microtasks",
    {
      "main.mjs": `
        const late = async () => (await import("./root.mjs")).late;
        export default await new Thread(async () => [await Promise.all([late(), late()]), await require("./file.cjs").done]).asyncJoin();`,
      "root.mjs": `import "./back.cjs"; import { drainMicrotasks } from "bun:jsc"; drainMicrotasks(); export const late = Number("1");`,
      "drains.mjs": `import "./back.cjs"; import { drainMicrotasks } from "bun:jsc"; drainMicrotasks();`,
      "above.mjs": `import "./back.cjs"; import "./file.cjs";`,
      "back.cjs": `if (runs.never) require("./root.mjs"), require("./drains.mjs"), require("./above.mjs");`,
      "file.cjs": `exports.done = import("./above.mjs").then(() => true); require("./drains.mjs");`,
    },
    [[1, 1], true],
  ],
  [
    "a thread takes the exports of built-in modules in their turn, in a possible cycle",
    {
      "main.mjs": `export default new Thread(() => require("./root.mjs").default).join();`,
      "root.mjs": `
        import "./middle.mjs"; import { isAscii, isUtf8 } from "node:buffer"; import "./later.cjs"; import "./back.cjs";
        export default [isAscii(new Uint8Array(1)), isUtf8(new Uint8Array(1))];`,
      "middle.mjs": `import "./earlier.cjs";`,
      "earlier.cjs": `require("node:buffer").isAscii = () => "patched";`,
      "later.cjs": `require("node:buffer").isUtf8 = () => "patched";`,
      "back.cjs": `if (runs.never) require("./root.mjs");`,
    },
    ["patched", true],
  ],
  [
    "later importers get all exports of a file whose cycle a thread has loaded",
    {
      "main.mjs": `
        const late = async () => (await import("./file.cjs")).late;
        new Thread(() => require("./file.cjs")).join();
        export default [await new Thread(late).asyncJoin(), await late(), runs];`,
      "back.mjs": `import * as file from "./file.cjs"; export const early = file.early;`,
      "file.cjs": `ran("file"); exports.early = 1; exports.late = require("./back.mjs").early + 1;`,
    },
    [2, 2, { file: 1 }],
  ],
  ...["root.mjs", "file.cjs"].map((first): (typeof cases)[number] => [
    `importers get the error of a file whose cycle a thread has entered at ${first}`,
    {
      "main.mjs": `
        const first = new Thread(() => outcome(() => require("./${first}"))).join();
        export default [first, await import("./file.cjs").catch(error => error.name), outcome(() => require("./root.mjs"))];`,
      "root.mjs": `import "./file.cjs";`,
      "back.mjs": `import "./file.cjs";`,
      "file.cjs": `if (!runs.file) { ran("file"); require("./back.mjs"); } throw new RangeError();`,
    },
    Array(3).fill("RangeError"),
  ]),
  [
    "the last files of a large CommonJS cycle load as fast as the first",
    {
      "main.mjs": `
        new Thread(() => {}).join();
        const { times } = require("./index.cjs");
        export default Math.min(...times.slice(-80)) < 4 * Math.min(...times.slice(20, 100));`,
      "index.cjs": `
        exports.times = [${Array.from({ length: commonJSCycle }, (_, index) => `() => require("./lib${index}.cjs")`)}].map(load => {
          const start = performance.now();
          load();
          return performance.now() - start;
        });`,
      ...Object.fromEntries(
        Array.from({ length: commonJSCycle }, (_, index) => [
          `lib${index}.cjs`,
          `exports.all = [${[1, 2, 3].map(back => `require("./${index < back ? "index" : `lib${index - back}`}.cjs")`)}];`,
        ]),
      ),
    },
    true,
  ],
  [
    "a deferred module waits for a dependency that another thread evaluates",
    {
      "main.mjs": `
        import defer * as deferred from "./deferred.mjs";
        new Thread(() => require("./slow.mjs"));
        until("slow");
        signal("asks");
        export default outcome(() => deferred.copy);`,
      "deferred.mjs": `import { value } from "./slow.mjs"; export const copy = value;`,
      "slow.mjs": `signal("slow"); until("asks"); letOthersBlock(); export const value = Number("3");`,
    },
    3,
  ],
  [
    "after the first Thread, a module awaits a helper that imports its importer",
    {
      "main.mjs": `new Thread(() => {}).join(); await import("./a.mjs"); export default runs;`,
      "a.mjs": `import { load } from "./load.mjs"; await 0; await load();`,
      "load.mjs": `export const load = () => import("./b.mjs");`,
      "b.mjs": `import "./a.mjs"; ran("b");`,
    },
    { b: 1 },
  ],
  ...["load()", "new Thread(load).asyncJoin()"].map((call): (typeof cases)[number] => [
    `a later importer gets all exports of a file that was imported back: ${call}`,
    {
      "main.mjs": `
        new Thread(() => {}).join();
        const load = () => require("./calls.mjs").default;
        export default (await ${call}).count;`,
      "calls.mjs": `export default import("./file.cjs").then(() => import("./later.mjs"));`,
      "file.cjs": `exports.first = 1; require("./back.mjs"); exports.count = 7;`,
      "back.mjs": `import * as file from "./file.cjs"; ran(Object.keys(file));`,
      "later.mjs": `export { count } from "./file.cjs";`,
    },
    7,
  ]),
  ...["* as file", "{ value as file }"].map((clause): (typeof cases)[number] => [
    `two threads that load its importer both get the error of a file: ${clause}`,
    {
      "main.mjs": `
        const thread = new Thread(() => (until("runs"), signal("asks"), outcome(() => require("./root.mjs").default)));
        export default [await import("./root.mjs").then(root => root.default, error => error.name), await thread.asyncJoin(), runs];`,
      "root.mjs": `import ${clause} from "./file.cjs"; ran("root"); export default typeof file.value;`,
      "file.cjs": `
        ran("file"); signal("runs"); until("asks"); letOthersBlock();
        if (!globalThis.never) throw new RangeError();
        exports.value = require("./root.mjs");`,
    },
    ["RangeError", "RangeError", { file: 1 }],
  ]),
  [
    "a file keeps its error when a thread that it started has imported it",
    {
      "main.mjs": `export default await import("./root.mjs").then(() => "lost", error => error.name);`,
      "root.mjs": `import * as file from "./file.cjs"; export default typeof file.value;`,
      "other.mjs": `import * as file from "./file.cjs"; export const get = () => file.value;`,
      "file.cjs": `
        exports.early = 1;
        new Thread(() => (signal("asks"), import("./other.mjs").catch(() => {})));
        until("asks"); letOthersBlock();
        if (!globalThis.never) throw new RangeError();
        exports.value = 1;`,
    },
    "RangeError",
  ],
  [
    "a thread waits for the rest of a cycle",
    {
      "main.mjs": `
        new Thread(() => require("./a.cjs"));
        export default new Thread(() => (until("b"), signal("asks"), require("./b.cjs").a.isDone)).join() ?? null;`,
      "a.cjs": `require("./b.cjs"); signal("b"); until("asks"); exports.isDone = true;`,
      "b.cjs": `exports.a = require("./a.cjs");`,
    },
    true,
  ],
  [
    "a member of a cycle starts a thread that imports a later member",
    {
      "main.mjs": `import "./a.mjs"; export default runs;`,
      "a.mjs": `import "./b.mjs"; import "./c.mjs"; import "./d.mjs";`,
      "b.mjs": `import "./a.mjs"; globalThis.done = [0]; new Thread(() => import("./d.mjs")); until("d");`,
      "c.mjs": `Atomics.store(done, 0, 1);`,
      "d.mjs": `import "./a.mjs"; signal("d"); while (!Atomics.load(done, 0)); ran("d");`,
    },
    { d: 1 },
  ],
  [
    "threads require many CommonJS modules at once",
    {
      "main.mjs": `
        import loads from "./loads.cjs";
        const sums = inParallel(i => (until("all", 4), (i & 1 ? loads.toReversed() : loads).reduce((sum, load) => sum + load(), 0)));
        export default [sums, Object.keys(runs).length, [...new Set(Object.values(runs))]];`,
      "loads.cjs": `module.exports = [${many.map(name => `() => require("./${name}").value`)}];`,
      ...Object.fromEntries(many.map(name => [name, `ran("${name}"); exports.value = 1;`])),
    },
    [four(many.length), many.length, [1]],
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
    "an older thread waits for a cycle that has started a thread",
    {
      "main.mjs": `
        const older = new Thread(() => (until("b"), signal("asks"), require("./b.cjs").a.isDone));
        new Thread(() => require("./a.cjs"));
        export default older.join() ?? null;`,
      "a.cjs": `
        require("./b.cjs");
        new Thread(() => (require("./b.cjs"), signal("b")));
        until("asks");
        exports.isDone = true;`,
      "b.cjs": `exports.a = require("./a.cjs");`,
    },
    true,
  ],
  [
    "an older thread waits for a cycle that a started thread has added to",
    {
      "main.mjs": `
        const older = new Thread(() => (until("q"), signal("asks"), require("./q.cjs").p.a.isDone));
        new Thread(() => require("./a.cjs"));
        export default older.join() ?? null;`,
      "a.cjs": `new Thread(() => (require("./p.cjs"), signal("q"))); until("asks"); exports.isDone = true;`,
      "p.cjs": `require("./q.cjs"); exports.a = require("./a.cjs");`,
      "q.cjs": `exports.p = require("./p.cjs");`,
    },
    true,
  ],
  [
    "a module joins a cycle whose member a sibling thread has required meanwhile",
    {
      "main.mjs": `
        const older = new Thread(() => (until("p ends"), signal("asks"), require("./p.cjs").b.a.isDone));
        new Thread(() => require("./a.cjs"));
        export default older.join() ?? null;`,
      "a.cjs": `
        require("./b.cjs");
        new Thread(() => (require("./p.cjs"), signal("p ends")));
        new Thread(() => (until("p runs"), require("./b.cjs"), signal("b")));
        until("asks");
        exports.isDone = true;`,
      "b.cjs": `exports.a = require("./a.cjs");`,
      "p.cjs": `signal("p runs"); until("b"); exports.b = require("./b.cjs");`,
    },
    true,
  ],
  [
    "a thread that has given up on a cycle waits once that has grown",
    {
      "main.mjs": `
        const older = new Thread(() => {
          until("b runs");
          require("./c.cjs");
          signal("gave up");
          until("b ends");
          signal("asks");
          return require("./c.cjs").b.a.isDone;
        });
        require("./a.cjs");
        export default older.join() ?? null;`,
      "a.cjs": `require("./b.cjs"); signal("b ends"); until("asks"); letOthersBlock(); exports.isDone = true;`,
      "b.cjs": `require("./c.cjs"); signal("b runs"); until("gave up"); exports.a = require("./a.cjs");`,
      "c.cjs": `exports.b = require("./b.cjs");`,
    },
    true,
  ],
  [
    "an older thread waits for a cycle of the main thread that has joined another",
    {
      "main.mjs": `
        const older = new Thread(() => (until("b"), signal("asks"), require("./b.cjs").a.isDone));
        globalThis.joined = new Thread(() => (until("a runs"), require("./b.cjs")));
        require("./a.cjs");
        export default older.join() ?? null;`,
      "a.cjs": `
        require("./b.cjs");
        signal("a runs");
        joined.join();
        new Thread(() => require("./b.cjs")).join();
        signal("b");
        until("asks");
        letOthersBlock();
        exports.isDone = true;`,
      "b.cjs": `exports.a = require("./a.cjs");`,
    },
    true,
  ],
  [
    "threads get a large cycle of modules when all of it has run",
    {
      "main.mjs": `
        const ask = () => (until("begun"), signal("asks"), require("./m${cycle - 1}.mjs"), Object.keys(runs).length);
        const threads = Array.from({ length: 4 }, () => new Thread(ask));
        require("./m0.mjs");
        export default threads.map(thread => thread.join());`,
      ...Object.fromEntries(
        Array.from({ length: cycle }, (_, k) => [
          `m${k}.mjs`,
          `import "./m${(k + 1) % cycle}.mjs"; import "./m${k >> 1}.mjs"; ran(${k}); ${k === cycle - 1 ? `signal("begun"); until("asks", 4);` : ""}`,
        ]),
      ),
    },
    four(cycle),
  ],
  [
    "a thread that has given up on one member of a cycle still waits for the outer one",
    {
      "main.mjs": `
        const thread = new Thread(() => (until("c has run"), require("./b.cjs"), signal("has b"), require("./c.cjs").a.late));
        require("./a.cjs");
        export default thread.join();`,
      "a.cjs": `require("./b.cjs"); exports.late = 1;`,
      "b.cjs": `require("./c.cjs"); signal("c has run"); until("has b"); for (let i = 0; i < 20_000; i++) ran("b");`,
      "c.cjs": `exports.a = require("./a.cjs"); exports.b = require("./b.cjs");`,
    },
    1,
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
  [
    "a module joins an older thread that already awaits it",
    {
      "main.mjs": `
        const thread = new Thread(async () => {
          until("begun");
          setImmediate(signal, "importing");
          return (await import("./lib.mjs")).early;
        });
        globalThis.older = thread;
        export default (await import("./lib.mjs")).joined;`,
      "lib.mjs": `
        export const early = 1;
        await new Promise(resolve => setImmediate(() => resolve((signal("begun"), until("importing")))));
        export const joined = await older.join();`,
    },
    1,
  ],
  [
    "a module is blocked on an older thread that loads it",
    {
      "main.mjs": `
        const thread = new Thread(() => {
          until("begun");
          const keys = Object.keys(require("./lib.cjs"));
          signal("loaded");
          return keys;
        });
        require("./lib.cjs");
        export default thread.join();`,
      "lib.cjs": `exports.early = 1; signal("begun"); until("loaded"); exports.late = 2;`,
    },
    ["early"],
  ],
  [
    "an import is rejected if its top-level await needs the thread that is joining",
    {
      "main.mjs": `
        const begun = (globalThis.begun = Promise.withResolvers());
        const pending = import("./lib.mjs");
        await begun.promise;
        const load = () => import("./above.mjs").then(module => module.seen, error => error.message.split(":")[0]);
        const early = [new Thread(load), new Thread(load)].map(thread => thread.join());
        await pending;
        export default await Promise.all([...early, new Thread(load).asyncJoin()]);`,
      "above.mjs": `import { value } from "./lib.mjs"; export const seen = value;`,
      "lib.mjs": `begun.resolve(); await new Promise(setImmediate); export const value = 1;`,
    },
    ["Deadlock", "Deadlock", 1],
  ],
  [
    "an import is not rejected while some thread can end its top-level await",
    {
      "main.mjs": `
        const begun = (globalThis.begun = Promise.withResolvers());
        const steps = (globalThis.steps = [0, 1, 2].map(() => Promise.withResolvers()));
        import("./lib.mjs");
        await begun.promise;
        // Each takes longer than the period of the check.
        const thread = new Thread(async () => {
          setTimeout(() => (steps[0].resolve(), signal("timer")), 120);
          return (await import("./lib.mjs")).value;
        });
        new Thread(() => {
          until("timer");
          Atomics.wait({ key: 0 }, "key", 0, 120);
          steps[1].resolve();
          setTimeout(steps[2].resolve, 120);
        });
        export default await thread.join();`,
      "lib.mjs": `begun.resolve(); for (const step of steps) await step.promise; export const value = 1;`,
    },
    1,
  ],
  [
    "a CommonJS module that a thread imported while it ran has all its names afterwards",
    {
      "main.mjs": `
        const during = [await require("./required.cjs").keys, await (await import("./imported.cjs")).keys];
        const after = [await import("./required.cjs"), await import("./imported.cjs")];
        export default [during, after.map(module => Object.keys(module)), (await import("./above.mjs")).sum];`,
      "above.mjs": `import { late as a } from "./required.cjs"; import { late as b } from "./imported.cjs"; export const sum = a + b;`,
      "required.cjs": `
        exports.early = 1;
        exports.keys = new Thread(async () => Object.keys(await import("./required.cjs"))).join();
        exports.late = 2;`,
      "imported.cjs": `
        exports.early = 1;
        exports.keys = new Thread(async () => Object.keys(await import("./imported.cjs"))).join();
        exports.late = 2;`,
    },
    [Array(2).fill(["default", "early"]), Array(2).fill(["default", "early", "keys", "late"]), 4],
  ],
];

let dir: ReturnType<typeof tempDir>;
let executable: string;

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

// See isExternalSpecifier in leaksan.supp. To match a suppression, each process would spend seconds in the symbolizer.
const envWithoutFalseLeak = isASAN ? { ...bunEnv, Malloc: "1" } : bunEnv;

/** Returns whether there is an executable. A hardened build must refuse to make one. */
async function compileWithPackagesOnDisk(entry: string, outfile: string, ...moreFlags: string[]) {
  const flags = ["--aot-allow-code-from-disk", "--external", "package/*", "--outfile", outfile, ...moreFlags];
  const refusal = { stderr: expect.stringContaining(`${flags[0]} is not available in this build`), exitCode: 1 };
  expect(await run(bunExe(), "compile", entry, ...flags)).toMatchObject(isHardened ? refusal : { exitCode: 0 });
  return !isHardened;
}

beforeAll(async () => {
  const names = "{ runs, ran, signal, until, inParallel, letOthersBlock, outcome }";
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

test.concurrent.each([
  "a thread waits for the rest of a cycle",
  "an older thread waits for a cycle that has started a thread",
  "an older thread waits for a cycle that a started thread has added to",
  "a module joins a cycle whose member a sibling thread has required meanwhile",
  "an older thread waits for a cycle of the main thread that has joined another",
])("on one carrier, %s", async name => {
  await using proc = Bun.spawn({
    cmd: [executable, name],
    env: { ...bunEnv, BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" },
    stderr: "pipe",
  });
  expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual(["true\n", "", 0]);
});

test.concurrent(
  "threads require the same files at once in a program that reads module.children",
  () => {
    const users = [0, 1, 2, 3].map(index => `user${index}.cjs`);
    const libraries = many.slice(0, 16);
    const sum = libraries.map(name => `require("./${name}").value`).join(" + ");
    return expectCompiledRaceToPrint(
      {
        "main.cjs": `
          const users = [${users.map(name => `require("./${name}")`)}];
          const threads = users.map(() => new Thread(() => {
            let sum = 0;
            for (let i = 0; i < ${cycle}; i++) sum += users[i & 3].use();
            return sum / ${cycle};
          }));
          console.log(threads.map(thread => thread.join()).join(), module.children.map(user => user.children.length).join());`,
        ...Object.fromEntries(users.map(name => [name, `exports.use = () => ${sum};`])),
        ...Object.fromEntries(libraries.map(name => [name, `exports.value = 1;`])),
      },
      `${four(16)} ${four(16)}\n`,
    );
  },
  120_000,
);

test.concurrent(
  "a file that throws is no child of one that has waited for it",
  () => {
    const user = `exports.load = () => require("./lib.cjs");`;
    return expectCompiledRaceToPrint(
      {
        "main.cjs": `
          const first = require("./first.cjs"), second = require("./second.cjs");
          const { until, outcome } = require("./helpers.cjs");
          const thread = new Thread(() => (until("lib"), outcome(second.load)));
          console.log(outcome(first.load), thread.join(), module.children.map(child => child.children.length).join());`,
        "helpers.cjs": helpers,
        "first.cjs": user,
        "second.cjs": user,
        "lib.cjs": `
          const { signal, letOthersBlock } = require("./helpers.cjs");
          signal("lib");
          letOthersBlock();
          throw new RangeError();`,
      },
      "RangeError RangeError 0,0,0\n",
    );
  },
  120_000,
);

const throwsBehindTemplates = `
  const tag = strings => strings;
  function inLoop(turns) { let last; for (let i = 0; i < turns; i++) last = tag\`b\`; return last; }
  class Holder { strings = tag\`c\`; }
  globalThis.sites.push(() => tag\`a\`, inLoop, () => new Holder().strings);
  throw new RangeError();`;

test.concurrent(
  "each run of a CommonJS file has template objects of its own",
  () =>
    expectCompiledRaceToPrint(
      {
        "main.cjs": `
          const sites = (globalThis.sites = []);
          for (let i = 0; i < 2; i++) try { require("./lib.cjs"); } catch {}
          const first = new Thread(() => sites.map(site => site(2))).join();
          console.log(new Set(first).size, sites.every((site, i) => site(2) === first[i]));`,
        "lib.cjs": throwsBehindTemplates,
      },
      "6 true\n",
    ),
  120_000,
);

test.concurrent(
  "threads that are the first to use a template of a file that runs again get one object",
  () =>
    expectCompiledRaceToPrint(
      {
        "main.cjs": `
          const { inParallel, until } = require("./helpers.cjs");
          const sites = (globalThis.sites = []);
          for (let i = 0; i < ${cycle}; i++) try { require("./lib.cjs"); } catch {}
          // A thread that is behind makes nothing, so it catches up.
          const seen = inParallel(() => (until("all", 4), sites.map(site => site(2))));
          console.log(sites.filter((site, i) => seen.some(own => own[i] !== site(2))).length);`,
        "helpers.cjs": helpers,
        "lib.cjs": throwsBehindTemplates,
      },
      "0\n",
    ),
  120_000,
);

// `bun test --aot` gives its tests five seconds, so these do not share the processors with other compilations.
test.serial(
  "threads import through the loader at once in a test run",
  async () => {
    const names = Array.from({ length: isDebug || isASAN ? 40 : 200 }, (_, index) => `lib${index}`);
    using tests = tempDir("threads-compiled-loader", {
      // With a require() of its importer, even one that never runs, a graph goes through the loader that all threads share.
      ...Object.fromEntries(
        names.flatMap(name => [
          [`${name}.mjs`, `import "./${name}.cjs"; export const name = "${name}";`],
          [`${name}.cjs`, `exports.ran = true; if (process.env.NEVER) require("./${name}.mjs");`],
        ]),
      ),
      "helpers.cjs": helpers,
      "a.test.js": `
        import { expect, test } from "bun:test";
        import { signal, until } from "./helpers.cjs";
        const loads = [${names.map(name => `() => import("./${name}.mjs")`)}];
        const arrived = new Int32Array(1);
        function work(part) {
          const pending = loads.filter((_, i) => i % 4 === part).map(load => load());
          signal("all"), until("all", 4), Atomics.add(arrived, 0, 1);
          for (const end = performance.now() + 20; Atomics.load(arrived, 0) < 4 && performance.now() < end; );
          return Promise.all(pending);
        }
        test("imports", async () => {
          const loaded = await Promise.all([...[1, 2, 3].map(part => new Thread(work, part).asyncJoin()), work(0)]);
          expect(new Set(loaded.flat()).size).toBe(loads.length);
        });`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot")).toMatchObject(endOfCompiledTestRun(1));
  },
  120_000,
);

test.serial(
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
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads", "--isolate")).toMatchObject(
      endOfCompiledTestRun(2),
    );
  },
  120_000,
);

test.concurrent(
  "a thread loads code from disk",
  async () => {
    const inner = `${isWindows ? "B:/~BUN" : "/$bunfs"}/root/inner.mjs`;
    using own = tempDir("threads-compiled-disk", {
      "main.mjs": `
        import "./inner.mjs";
        const value = load => load().then(it => it.value ?? null, error => error.message);
        const onThread = load => new Thread(() => value(load)).asyncJoin();
        const provide = contents => Bun.plugin({ setup: build => void build.module("package/virtual", () => ({ loader: "js", contents })) });
        const evict = async () => {
          for (const path in require.cache) if (path.endsWith("counts.cjs")) delete require.cache[path];
          await new Promise(setImmediate);
          Bun.gc(true);
          return { loader: "js", contents: "export {};" };
        };
        globalThis.order = [];
        console.log(JSON.stringify({
          getter: [await onThread(() => import("./getter.mjs")), globalThis.didRun],
          statement: await onThread(() => import("package/imports.mjs")),
          order: await onThread(() => import("./order.mjs")),
          builtins: await onThread(() => import("./builtins.mjs")),
          preloaded: (await onThread(() => import("package/plain.mjs")), await onThread(() => import("./cycle.mjs")), globalThis.didFinish),
          partOfFailedLoad: [
            await value(() => import("./loaded.mjs")),
            await onThread(async () => require("./whole.mjs")),
            await value(() => import("./whole.mjs")),
            await value(async () => require("./part.mjs")),
          ],
          failed: (provide("import 'package/missing.mjs'; export const value = 1;"), await onThread(() => import("./retried.mjs"))),
          retried: (provide("export const value = 2;"), await value(() => import("./retried.mjs"))),
          evicted: (Bun.plugin({ setup: build => void build.module("package/evicts", evict) }), await onThread(() => import("./evicted.mjs"))),
        }));`,
      "inner.mjs": `export const value = Date.now(); globalThis.inner = import.meta.path;`,
      "getter.mjs": `export { value } from "package/getter.cjs";`,
      "node_modules/package/getter.cjs": `globalThis.didRun = true; Object.defineProperty(exports, "value", { enumerable: true, get: require.bind(null, inner) });`,
      "node_modules/package/imports.mjs": `export { value } from "${inner}";`,
      "order.mjs": `import "./middle.mjs"; import "./near.cjs"; import "package/between.cjs"; import "./last.cjs"; export const value = order;`,
      "middle.mjs": `import "./deep.cjs";`,
      "deep.cjs": `exports.place = order.push("deep");`,
      "near.cjs": `exports.place = order.push("near");`,
      "node_modules/package/between.cjs": `exports.place = order.push("between");`,
      "last.cjs": `exports.place = order.push("last");`,
      "builtins.mjs": `
        import { hostname } from "node:os";
        import "package/patches.cjs";
        import { existsSync } from "node:fs";
        export const value = [hostname.name, existsSync.name];`,
      "node_modules/package/patches.cjs": `require("node:os").hostname = require("node:fs").existsSync = function patched() {};`,
      "cycle.mjs": `import "./back.cjs"; import "package/plain.mjs";`,
      "back.cjs": `require("./cycle.mjs"); globalThis.didFinish = true;`,
      "node_modules/package/plain.mjs": `export const value = 1;`,
      "loaded.mjs": `export { value } from "package/plain.mjs";`,
      "whole.mjs": `import "./part.mjs"; import "./throws.cjs";`,
      "part.mjs": `import "./throws.cjs"; import "./loaded.mjs"; export const value = Date.now();`,
      "throws.cjs": `exports.value = 1; if (!globalThis.never) throw new Error("thrown");`,
      "evicted.mjs": `export { value } from "package/counts.cjs"; import "package/evicts";`,
      "node_modules/package/counts.cjs": `exports.value = globalThis.count = (globalThis.count ?? 0) + 1;`,
      "retried.mjs": `export { value } from "package/virtual";`,
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    if (!(await compileWithPackagesOnDisk(join(String(own), "main.mjs"), outfile))) return;
    await using proc = Bun.spawn({ cmd: [outfile], cwd: String(own), env: envWithoutFalseLeak, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      getter: [null, true],
      statement: expect.stringContaining("code that is loaded from disk can't import files that were compiled"),
      order: ["near", "deep", "between", "last"],
      builtins: ["hostname", "patched"],
      preloaded: true,
      partOfFailedLoad: [1, "thrown", "thrown", "thrown"],
      failed: expect.stringContaining("Cannot find package 'package'"),
      retried: 2,
      evicted: 1,
    });
    expect(exitCode).toBe(0);
  },
  120_000,
);

test.concurrent.each([
  ["main.cjs", "file"],
  ["main.cjs", "sibling"],
  ["main.mjs", "file"],
])(
  "%s gets a module after a file that it imports and that a thread waits for, on the main thread: the %s can require it",
  async (entry, requirer) => {
    const untaken = `if (globalThis.never) require("./root.mjs");`;
    const importer = `${requirer === "sibling" ? `import "./sibling.cjs";` : ""} import * as file from "./file.cjs"; export const seen = file.late;`;
    const print = `console.log([seen, Thread.current === main, thread.join()].join());`;
    using own = tempDir("threads-compiled-inside", {
      "helpers.cjs": helpers,
      "main.cjs": `const { main, thread } = require("./start.cjs"); const { seen } = require("./root.mjs"); ${print}`,
      "main.mjs": `import { main, thread } from "./start.cjs"; import { seen } from "./root.mjs"; ${print}`,
      "start.cjs": `
        const { signal, until } = require("./helpers.cjs");
        exports.main = Thread.current;
        exports.thread = new Thread(() => {
          until("runs");
          // There is one carrier, so this runs when require() has blocked.
          new Thread(() => signal("waits"));
          return require("./other.mjs").seen;
        });`,
      "root.mjs": `import "package/lib.mjs"; ${importer}`,
      "other.mjs": importer,
      "sibling.cjs": untaken,
      "file.cjs": `
        const { signal, until } = require("./helpers.cjs");
        signal("runs"); until("waits");
        require("package/lib.mjs");
        ${requirer === "file" ? untaken : ""}
        exports.late = 2;`,
      "node_modules/package/lib.mjs": `export const value = 1;`,
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    if (!(await compileWithPackagesOnDisk(join(String(own), entry), outfile))) return;
    const env = { ...envWithoutFalseLeak, BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
    await using proc = Bun.spawn({ cmd: [outfile], cwd: String(own), env, stderr: "pipe" });
    expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual(["2,true,2\n", "", 0]);
  },
  120_000,
);

test.concurrent(
  "threads import what throws in a cycle, is a polyfill, is missing, or is loaded by a plugin for two at once",
  async () => {
    using own = tempDir("threads-compiled-outcomes", {
      "helpers.cjs": helpers,
      "main.mjs": `
        import { outcome, runs, signal, until } from "./helpers.cjs";
        const how = process.argv[2];
        const main = Thread.current;
        const settled = promise => promise.then(module => module.value, error => error.name);
        function onLoad() {
          signal("calls");
          until("calls", 2);
          if (Thread.current === main) until("waits");
          // There is one carrier, so this runs when the load has ended or blocked.
          else new Thread(() => signal("waits"));
          if (how === "syntax") return { contents: "export const value;", loader: "js" };
          return new Promise(setImmediate).then(() => {
            if (how === "reject") throw new RangeError();
            return { contents: "export const value = 1;", loader: "js" };
          });
        }
        setImmediate(async () => {
          if (how === "throw") {
            const load = () => settled(import("./app.mjs"));
            return console.log([await new Thread(load).asyncJoin(), await new Thread(load).asyncJoin(), await load()].join());
          }
          if (how === "missing") return console.log(new Thread(() => outcome(() => require("./above.mjs"))).join(), ...Object.keys(runs));
          if (how === "parent") {
            const first = await new Thread(() => settled(import("./top.mjs"))).asyncJoin();
            const load = () => settled(import("./app.mjs"));
            return console.log([first, await new Thread(load).asyncJoin(), await load()].join());
          }
          if (how === "evicted" || how === "retried") {
            const load = () => new Thread(() => settled(import("./hoists.mjs"))).asyncJoin();
            await load();
            if (how === "retried") await load();
            for (const path in require.cache) if (path.endsWith("index.mjs")) delete require.cache[path];
            Bun.plugin({ setup: build => void build.onLoad({ filter: /index.mjs$/ }, () => ({ contents: "export const value = 2;", loader: "js" })) });
            return console.log(String(await load()));
          }
          if (how === "unlinked") {
            const first = await new Thread(() => settled(import("./hoists.mjs"))).asyncJoin();
            return console.log([first, await settled(import("./cycle.mjs"))].join());
          }
          if (how === "order") return console.log(new Thread(() => require("./polyfilled.mjs").seen).join());
          Bun.plugin({ name: "plugin", setup: build => void build.onLoad({ filter: /hooked.mjs$/ }, onLoad) });
          const thread = new Thread(() => settled(import("./root.mjs")));
          until("calls");
          const loads = [settled(import("package/hooked.mjs")), thread.asyncJoin()];
          if (how === "fulfill") loads.push(settled(import("./plain.mjs")));
          console.log((await Promise.all(loads)).join());
        });`,
      "root.mjs": `import "./back.cjs"; export { value } from "package/hooked.mjs";`,
      "back.cjs": `if (globalThis.never) require("./root.mjs");`,
      "plain.mjs": `export { value } from "package/hooked.mjs";`,
      "app.mjs": `export { value } from "package/index.mjs"; import "./helper.cjs";`,
      "helper.cjs": `require("package/index.mjs");`,
      "above.mjs": `import "./before.cjs"; import "./broken.mjs"; import "./after.cjs";`,
      "broken.mjs": `import "./missing.mjs";`,
      "before.cjs": `require("./helpers.cjs").ran("before");`,
      "after.cjs": `require("./helpers.cjs").ran("after");`,
      "top.mjs": `export { value } from "./app.mjs";`,
      "hoists.mjs": `
        export { value } from "package/index.mjs"; import { EOL } from "node:os"; import * as other from "package/hooked.mjs";
        export function read() { return EOL.length + other.value; }`,
      "cycle.mjs": `import "./calls.mjs"; import { read } from "./hoists.mjs"; export function get() { return read(); }`,
      "calls.mjs": `import { get } from "./cycle.mjs"; console.log(get());`,
      "polyfilled.mjs": `import "package/polyfill.mjs"; export { seen } from "./user.cjs";`,
      "user.cjs": `exports.seen = globalThis.polyfill;`,
      "node_modules/package/polyfill.mjs": `import "./polyfill.cjs";`,
      "node_modules/package/polyfill.cjs": `globalThis.polyfill = exports.name = "polyfill";`,
      "node_modules/package/hooked.mjs": `export const value = 0;`,
      "node_modules/package/index.mjs": `import "./throws.cjs"; export const value = 1;`,
      "node_modules/package/throws.cjs": `require("./index.mjs"); throw new RangeError();`,
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    if (!(await compileWithPackagesOnDisk(join(String(own), "main.mjs"), outfile))) return;
    const env = { ...envWithoutFalseLeak, BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
    async function output(how: string) {
      await using proc = Bun.spawn({ cmd: [outfile, how], cwd: String(own), env, stderr: "pipe" });
      return [how, await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])];
    }
    const expected = {
      throw: ["RangeError,RangeError,RangeError\n", "", 0],
      parent: ["RangeError,RangeError,RangeError\n", "", 0],
      evicted: ["2\n", "", 0],
      retried: ["RangeError\n", "", 0],
      unlinked: ["RangeError,RangeError\n", "", 0],
      order: ["polyfill\n", "", 0],
      // As on the main thread, the files of a level run before the next level is resolved.
      missing: ["ResolveMessage before after\n", "", 0],
      reject: ["RangeError,RangeError\n", "", 0],
      syntax: ["BuildMessage,BuildMessage\n", "", 0],
      fulfill: ["1,1,1\n", "", 0],
    };
    expect(Object.fromEntries(await Promise.all(Object.keys(expected).map(output)))).toEqual(expected);
  },
  120_000,
);

test.concurrent(
  "a thread requires a module while another resolves its packages",
  async () => {
    using own = tempDir("threads-compiled-resolving", {
      "main.mjs": `
        let calls = 0;
        const load = () => require("./root.mjs").value;
        const onResolve = () => void (calls++ || console.log(new Thread(load).join()));
        Bun.plugin({ setup: build => void build.onResolve({ filter: /^package/ }, onResolve) });
        console.log(await new Thread(async () => (await import("./root.mjs")).value).asyncJoin());`,
      "root.mjs": `import "./back.cjs"; export { value } from "package/value.mjs";`,
      "back.cjs": `if (globalThis.never) require("./root.mjs");`,
      "node_modules/package/value.mjs": `export const value = 1;`,
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    if (!(await compileWithPackagesOnDisk(join(String(own), "main.mjs"), outfile))) return;
    await using proc = Bun.spawn({ cmd: [outfile], cwd: String(own), env: envWithoutFalseLeak, stderr: "pipe" });
    expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual(["1\n1\n", "", 0]);
  },
  120_000,
);

// Reading the getter for "./root.mjs" comes between two of the packages that it requests.
test.concurrent.each(["while the list is made", "while the list is walked"])(
  "a thread loads a module whose requests another thread lists: %s",
  async when => {
    const isWalked = when === "while the list is walked";
    const exportsOf = (first: number) =>
      Array.from({ length: 20 }, (_, i) => `export * from "package/${first + i}.mjs";`).join("\n");
    using own = tempDir("threads-compiled-listing", {
      "helpers.cjs": helpers,
      "main.cjs": `
        const { signal, until } = require("./helpers.cjs");
        const load = fn => { const { v0, v39, seen } = fn(); return [v0, v39, typeof seen].join(); };
        let listed = 0, walked = 0;
        Bun.plugin({ setup(build) {
          build.onLoad({ filter: /package.3\\.mjs$/ }, () => {
            if (${isWalked} && !walked++) { signal("walks"); until("listed"); }
            return { contents: "export const v3 = 3;", loader: "js" };
          });
          build.onLoad({ filter: /package.39\\.mjs$/ }, () => (signal("listed"), { contents: "export const v39 = 39;", loader: "js" }));
        } });
        const thread = new Thread(() => {
          until("lists");
          try { return load(() => require("./other.mjs")); } finally { signal("walks"); }
        });
        Object.defineProperty(exports, "late", { enumerable: true, get() {
          if (!listed++) { signal("lists"); until("walks"); }
          return 1;
        } });
        console.log(load(() => require("./root.mjs")));
        console.log(thread.join());`,
      "other.mjs": `export * from "./root.mjs";`,
      "root.mjs": `
        ${exportsOf(0)}
        import * as file from "./main.cjs";
        export const seen = () => file.late;
        ${exportsOf(20)}`,
      ...Object.fromEntries(
        Array.from({ length: 40 }, (_, i) => [`node_modules/package/${i}.mjs`, `export const v${i} = ${i};`]),
      ),
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    if (!(await compileWithPackagesOnDisk(join(String(own), "main.cjs"), outfile))) return;
    await using proc = Bun.spawn({ cmd: [outfile], cwd: String(own), env: envWithoutFalseLeak, stderr: "pipe" });
    expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual([
      "0,39,function\n0,39,function\n",
      "",
      0,
    ]);
  },
  120_000,
);

test.serial.each(["without", "after"])(
  "threads import the same modules in a compiled test run, %s a mock",
  async when => {
    const rounds = Array.from({ length: 20 }, (_, round) => round);
    const files: Record<string, string> = {
      "mocked.mjs": `export const value = 1;`,
      "main.test.js": `
        import { expect, mock, test } from "bun:test";
        ${when === "after" ? `mock.module("./mocked.mjs", () => ({ value: 2 })); await import("./mocked.mjs");` : ""}
        const rounds = [${rounds.map(round => `[() => import("./a${round}.mjs"), () => import("./b${round}.mjs")]`).join()}];
        const count = async load => Object.keys(await load()).length;
        test("counts", async () => {
          for (const [a, b] of rounds) {
            const threads = Array.from({ length: 8 }, (_, i) => new Thread(() => count(i % 2 ? a : b)).asyncJoin());
            expect(await Promise.all(threads)).toEqual([80, 40, 80, 40, 80, 40, 80, 40]);
          }
        });`,
    };
    for (const round of rounds) {
      const exportsFrom = (first: number) =>
        Array.from({ length: 40 }, (_, i) => `export * from "./m${round}_${first + i}.mjs";`).join("");
      for (let i = 0; i < 80; i++) files[`m${round}_${i}.mjs`] = `export const v${i} = ${i};`;
      files[`file${round}.cjs`] = `if (globalThis.never) require("./a${round}.mjs");`;
      files[`a${round}.mjs`] = `import "./file${round}.cjs"; ${exportsFrom(0)}`;
      files[`b${round}.mjs`] = `export * from "./a${round}.mjs"; ${exportsFrom(40)}`;
    }
    using own = tempDir("threads-compiled-test-run-imports", files);
    const flags = when === "after" ? ["--useJSThreads"] : [];
    expect(await run(bunExe(), "test", `--cwd=${own}`, "--aot", ...flags)).toMatchObject(endOfCompiledTestRun(1));
  },
  120_000,
);

test.serial(
  "threads have loads of their own in a compiled test run without mocks",
  async () => {
    using tests = tempDir("threads-compiled-own-loads", {
      "main.test.js": `
        import { expect, test } from "bun:test";
        import { main, thread } from "./start.cjs";
        const isOnMain = Thread.current === main;
        test("start", async () => expect([isOnMain, await thread.asyncJoin()]).toEqual([true, 1]));
        test("cycle", async () => {
          new Thread(() => require("./file.cjs")).join();
          expect((await import("./file.cjs")).late).toBe(2);
        });`,
      "start.cjs": `exports.main = Thread.current; (exports.thread = new Thread(() => require("./other.mjs").value)).join();`,
      "other.mjs": `import "./start.cjs"; export const value = 1;`,
      "file.cjs": `exports.early = 1; exports.late = require("./back.mjs").early + 1;`,
      "back.mjs": `import * as file from "./file.cjs"; export const early = file.early;`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot")).toMatchObject(endOfCompiledTestRun(2));
  },
  120_000,
);

test.serial(
  "a file that registers a plugin and throws on a thread keeps its error in a compiled test run",
  async () => {
    using tests = tempDir("threads-compiled-registers", {
      "main.test.js": `
        import { expect, test } from "bun:test";
        const load = () => import("./registers.cjs").catch(error => error.message);
        test("once", async () => expect([await new Thread(load).asyncJoin(), await load()]).toEqual(["1", "1"]));`,
      "registers.cjs": `
        exports.run = globalThis.runs = (globalThis.runs ?? 0) + 1;
        Bun.plugin({ setup(build) { build.onResolve({ filter: /nothing$/ }, () => {}); } });
        throw new Error(exports.run);`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot")).toMatchObject(endOfCompiledTestRun(1));
  },
  120_000,
);

const mockOf = (name: string) =>
  `import { mock } from "bun:test"; mock.module("${name}", async () => (await new Promise(setImmediate), { EOL: "replaced" }));`;
test.serial.each([
  ["a mock of a file", "./original.mjs", mockOf("./original.mjs")],
  ["a mock of a built-in module", "node:os", mockOf("node:os")],
  ["a mock of a missing package", "missing", mockOf("missing")],
  [
    "a plugin's redirect",
    "./original.mjs",
    `Bun.plugin({ setup: build => void build.onResolve({ filter: /original.mjs$/ }, () => ({ path: require.resolve("./other.mjs") })) });`,
  ],
])(
  "a thread sees %s below a possible cycle in a compiled test run",
  async (_, specifier, preload) => {
    using tests = tempDir("threads-compiled-replaced", {
      "preload.js": preload,
      "main.test.js": `
        import { expect, test } from "bun:test";
        test("seen", async () => expect(await new Thread(async () => (await import("./root.mjs")).seen).asyncJoin()).toBe("replaced"));`,
      "root.mjs": `import "./back.cjs"; import { EOL } from "${specifier}"; export const seen = EOL;`,
      "back.cjs": `if (globalThis.never) require("./root.mjs");`,
      "original.mjs": `export const EOL = "original";`,
      "other.mjs": `export const EOL = "replaced";`,
    });
    const flags = preload.includes("mock.module") ? ["--useJSThreads"] : [];
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", ...flags, "--preload=./preload.js")).toMatchObject(
      endOfCompiledTestRun(1),
    );
  },
  120_000,
);

test.serial(
  "another thread in the file of a pending factory is not taken for the factory",
  async () => {
    const testFile = (starts: string, asks: string) => `
      import { expect, mock, test } from "bun:test";
      const here = fn => fn(), thread = fn => new Thread(fn).asyncJoin();
      const state = { started: false, asked: false };
      const until = async name => { while (!Atomics.load(state, name)) await new Promise(setImmediate); };
      mock.module("./mocked.mjs", async () => {
        await new Promise(setImmediate);
        Atomics.store(state, "started", true);
        await until("asked");
        return { value: "mock of " + (await thread(() => import("./mocked.mjs"))).value };
      });
      test("mock", async () => {
        const first = ${starts}(() => import("./mocked.mjs"));
        const second = ${asks}(async () => {
          await until("started");
          const loading = import("./mocked.mjs");
          Atomics.store(state, "asked", true);
          return loading;
        });
        expect([(await first).value, (await second).value]).toEqual(["mock of real", "mock of real"]);
      });`;
    using tests = tempDir("threads-compiled-mocks", {
      "mocked.mjs": `export const value = "real";`,
      "main-starts.test.js": testFile("here", "thread"),
      "main-asks.test.js": testFile("thread", "here"),
      "threads.test.js": testFile("thread", "thread"),
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads", "--isolate")).toMatchObject(
      endOfCompiledTestRun(3),
    );
  },
  120_000,
);

test.concurrent(
  "a thread imports the entry point that awaits it",
  async () => {
    using own = tempDir("threads-compiled-entry", {
      "main.mjs": `export const early = 1; await new Thread(() => import("./lib.mjs")).asyncJoin();`,
      "lib.mjs": `import([Bun.main].join("")).then(main => console.log(main.early));`,
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    expect(await run(bunExe(), "compile", join(String(own), "main.mjs"), "--outfile", outfile)).toMatchObject({
      exitCode: 0,
    });
    expect(await run(outfile)).toEqual({ stdout: "1", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "the first read of an exported function does not undo another thread's assignment",
  async () => {
    const names = Array.from({ length: 400 }, (_, i) => `f${i}`);
    using own = tempDir("threads-compiled-function-variables", {
      "lib.mjs": `
        ${names.map(name => `export function ${name}() {}`).join("\n")}
        export function assign(i) {
          switch (i) { ${names.map((name, i) => `case ${i}: ${name} = 1; break;`).join("\n")} }
        }`,
      "main.mjs": `
        import * as lib from "./lib.mjs";
        const names = Array.from({ length: ${names.length} }, (_, i) => "f" + i);
        const turn = new Int32Array(1);
        function meet(i) {
          Atomics.add(turn, 0, 1);
          while (Atomics.load(turn, 0) < 2 * i + 2);
        }
        const reader = new Thread(() => names.map((name, i) => (meet(i), lib[name])));
        for (let i = 0; i < names.length; i++) {
          meet(i);
          // A little later each time, at two rates: the read takes much longer with assertions.
          for (let k = 0; k < i * (i % 2 ? 4 : 32); k++) Atomics.load(turn, 0);
          lib.assign(i);
        }
        reader.join();
        console.log(names.filter(name => lib[name] !== 1).length);`,
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    expect(await run(bunExe(), "compile", join(String(own), "main.mjs"), "--outfile", outfile)).toMatchObject({
      exitCode: 0,
    });
    expect(await run(outfile)).toEqual({ stdout: "0", stderr: "", exitCode: 0 });
  },
  120_000,
);

describe.concurrent.each(["from source", "compiled"])("the importers of a top-level await, %s,", mode => {
  const settledByThread = {
    "config.mjs": `await new Promise(resolve => setImmediate(() => new Thread(resolve))); log("config");`,
  };
  const begunByThread = {
    "start.mjs": `new Thread(() => import("./config.mjs")); until("begun");`,
    "config.mjs": `signal("begun"); await new Thread(() => until("waiting")).asyncJoin(); log("config");`,
  };
  const withStatement = { "main.mjs": `import "./start.mjs"; import "./app.mjs"; import "./last.mjs"; log("entry");` };
  const withImportCalls = {
    "main.mjs": `
      import "./start.mjs"; import "./last.mjs";
      await import("./config.mjs");
      await import("./app.mjs");
      log("entry");`,
  };
  const opensStream = { "config.mjs": `${settledByThread["config.mjs"]} export const stream = new ReadableStream();` };
  const usesBoth = `log(outcome(() => (stream.getReader(), "stream"))); log(outcome(() => (process.chdir("."), "chdir")));`;
  const allOnThread = ["config on 1", "app on 1", "entry on 1"];
  const backOnMain = ["config on 1", "app", "entry"];

  test.each<[string, Record<string, string>, string[]]>([
    ["run on the Thread that settles it", { ...settledByThread, ...withStatement }, allOnThread],
    ["run on the Thread that began it", { ...begunByThread, ...withStatement }, allOnThread],
    [
      "stay on the main thread after import(), if a Thread settles it",
      { ...settledByThread, ...withImportCalls },
      backOnMain,
    ],
    [
      "stay on the main thread after import(), if a Thread began it",
      { ...begunByThread, ...withImportCalls },
      backOnMain,
    ],
    [
      "stay on the main thread with asyncJoin()",
      { "config.mjs": `await new Thread(() => until("waiting")).asyncJoin(); log("config");`, ...withStatement },
      ["config", "app", "entry"],
    ],
    [
      "can use what the module opened on the Thread, but not the APIs of the main thread",
      { ...opensStream, "main.mjs": `import { stream } from "./config.mjs"; ${usesBoth}` },
      ["config on 1", "stream on 1", "ConcurrentAccessError on 1"],
    ],
    [
      "can use the APIs of the main thread after import(), but not what the module opened on the Thread",
      { ...opensStream, "main.mjs": `const { stream } = await import("./config.mjs"); ${usesBoth}` },
      ["config on 1", "ConcurrentAccessError", "chdir"],
    ],
  ])(
    "%s",
    async (_, own, lines) => {
      const files = {
        "start.mjs": "",
        "app.mjs": `import "./config.mjs"; log("app");`,
        "last.mjs": `setImmediate(() => signal("waiting"));`,
        ...own,
      };
      const head = `import { outcome, signal, until } from "./helpers.cjs"; import { log } from "./log.mjs";`;
      using folder = tempDir("threads-importers", {
        ...Object.fromEntries(Object.entries(files).map(([name, text]) => [name, head + text])),
        "helpers.cjs": helpers,
        "log.mjs": `export const log = name => console.log(name + (Thread.current.id ? " on " + Thread.current.id : ""));`,
      });
      const main = join(String(folder), "main.mjs");
      const program = join(String(folder), isWindows ? "program.exe" : "program");
      if (mode === "compiled") {
        const flags = ["--aot-testing=CheckSharingAtRunTime", "--outfile", program];
        expect(await run(bunExe(), "compile", main, ...flags)).toMatchObject({ exitCode: 0 });
      }
      expect(await (mode === "compiled" ? run(program) : run(bunExe(), "--useJSThreads", main))).toEqual({
        stdout: lines.join("\n"),
        stderr: "",
        exitCode: 0,
      });
    },
    mode === "compiled" ? 120_000 : undefined,
  );
});

test("Threads of a node:vm context share a VM and end their loads in the order in which they began", async () => {
  const withSteps = (text: string) => `import { reach, until } from "./steps.cjs"; ${text}`;
  using dir = tempDir("threads-compiled-modules-of-other-realm", {
    "steps.cjs": `
      const state = { step: 0 };
      exports.reach = step => { Atomics.store(state, "step", step); Atomics.notify(state, "step"); };
      exports.until = step => { for (let seen; (seen = Atomics.load(state, "step")) < step; ) Atomics.wait(state, "step", seen); };`,
    "first.mjs": withSteps(`reach(1); until(2); export const value = 1;`),
    "second.mjs": withSteps(`reach(2); until(3); export const value = 2;`),
    "third.mjs": withSteps(`reach(4); export const value = 3;`),
    "main.mjs": withSteps(`
      import vm from "node:vm";
      new Thread(() => {}).join();
      const OtherThread = vm.runInNewContext("Thread"), junk = new Array(20000).fill(1.1);
      const callBelow = vm.runInNewContext("(fn, junk) => { (() => { fn(); })(...junk); }");
      const threads = [
        new OtherThread(() => {
          const { value } = require("./first.mjs");
          // This overwrites the frames of that load.
          callBelow(() => { reach(3); until(4); }, junk);
          return value;
        }),
        new OtherThread(() => { until(1); return [require("./second.mjs").value, require("./third.mjs").value]; }),
      ];
      console.log(threads.map(thread => thread.join()).join());`),
  });
  const executable = join(String(dir), isWindows ? "main.exe" : "main");
  const env = { ...bunEnv, BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
  const results = [];
  for (const cmd of [[bunExe(), "compile", "main.mjs", "--outfile", executable], [executable]]) {
    await using proc = Bun.spawn({ cmd, cwd: String(dir), env, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    results.push({ stdout, stderr, exitCode });
  }
  expect(results).toMatchObject([{ exitCode: 0 }, { stdout: "1,2,3\n", stderr: "", exitCode: 0 }]);
}, 120_000);

test.concurrent(
  "threads import a compiled module with many packages from disk at once",
  async () => {
    const indexes = Array.from({ length: 100 }, (_, i) => i);
    using own = tempDir("threads-compiled-requests", {
      ...Object.fromEntries(indexes.map(i => [`node_modules/package/${i}.mjs`, `export const v${i} = ${i};`])),
      "lib.mjs": indexes.map(i => `export * from "package/${i}.mjs";`).join("\n"),
      "main.mjs": `
        const arrived = new Int32Array(1), together = Number(process.argv[2]);
        async function load() {
          Atomics.add(arrived, 0, 1);
          while (Atomics.load(arrived, 0) < together);
          return Object.keys(await import("./lib.mjs")).length;
        }
        console.log((await Promise.all(Array.from({ length: 8 }, () => new Thread(load).asyncJoin()))).join());`,
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    const flags = ["--external", "package/*", "--outfile", outfile];
    expect(await run(bunExe(), "compile", join(String(own), "main.mjs"), ...flags)).toMatchObject({ exitCode: 0 });
    for (let i = 0; i < 10; i++) {
      await using proc = Bun.spawn({
        cmd: [outfile, i % 2 ? "8" : "0"],
        cwd: String(own),
        env: bunEnv,
        stderr: "pipe",
      });
      const result = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(result).toEqual([Array(8).fill(100) + "\n", "", 0]);
    }
  },
  120_000,
);

test.serial(
  "imports settle when the plugins of a compiled test run are cleared in the middle of them",
  async () => {
    const rounds = Array.from({ length: isDebug || isASAN ? 10 : 80 }, (_, round) => round);
    const requires = (...names: string[]) =>
      `step(); ${names.map(name => `try { require("./${name}"); } catch { step(); }`).join(" ")} step();`;
    const cycle = {
      "a.mjs": `import "./b.mjs"; import "./c.cjs"; step();`,
      "b.mjs": `import "./e.mjs"; import "./d.cjs"; step();`,
      "c.cjs": requires("a.mjs", "d.cjs", "e.mjs"),
      "d.cjs": requires("e.mjs", "c.cjs"),
      "e.mjs": `import "./a.mjs"; step();`,
    };
    using tests = tempDir("threads-compiled-cleared-plugins", {
      ...Object.fromEntries(rounds.map(round => [round, cycle])),
      "main.test.js": `
        import { test } from "bun:test";
        const spin = () => { for (const end = performance.now() + Math.random() * 0.4; performance.now() < end; ); };
        let counts;
        globalThis.step = () => { if (!Atomics.add(counts, 0, 1)) Bun.plugin.clearAll(); spin(); };
        async function settle(load) {
          Atomics.add(counts, 1, 1);
          while (Atomics.load(counts, 1) < 3);
          spin();
          try { await load(); } catch {}
        }
        test("rounds", async () => {
          for (const [own, ...others] of [${rounds.map(it => `[() => import("./${it}/d.cjs"), () => require("./${it}/d.cjs"), () => import("./${it}/a.mjs")]`)}]) {
            counts = new Int32Array(2);
            Bun.plugin({ setup: build => void build.onResolve({ filter: /nothing$/ }, () => {}) });
            await Promise.all([...others.map(load => new Thread(settle, load).asyncJoin()), settle(own)]);
          }
        }, 30_000);`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot")).toMatchObject(endOfCompiledTestRun(1));
  },
  120_000,
);

test.serial(
  "a namespace keeps a private field that a thread adds during spyOn()",
  async () => {
    const files = many.slice(0, isDebug || isASAN ? 60 : 200);
    using tests = tempDir("threads-spied-namespace", {
      ...Object.fromEntries(files.map(file => [file, `exports.value = 1; exports.method = () => {};`])),
      "spy.test.mjs": `
        import { expect, spyOn, test } from "bun:test";
        ${files.map((file, i) => `import * as namespace${i} from "./${file}";`).join("\n")}
        globalThis.namespaces = [${files.map((_, i) => `namespace${i}`)}];
        class Base { constructor(object) { return object; } }
        class Stamp extends Base { #field; static has = object => #field in object; }
        test("rounds", () => {
          // A namespace that a cache has read gets another structure at every change of its exports.
          for (const namespace of namespaces) for (let i = 0; i < 20; i++) expect(namespace.value).toBe(1);
          const spied = [0], stamped = [0];
          const thread = new Thread(() => {
            try {
              namespaces.forEach((namespace, i) => {
                while (Atomics.load(spied, 0) === i) Atomics.wait(spied, 0, i);
                new Stamp(namespace);
                Atomics.store(stamped, 0, i + 1);
              });
            } finally {
              Atomics.store(stamped, 0, -1);
            }
          });
          namespaces.forEach((namespace, i) => {
            Atomics.store(spied, 0, i + 1);
            Atomics.notify(spied, 0);
            while (Atomics.load(stamped, 0) === i) spyOn(namespace, "method").mockRestore();
          });
          thread.join();
          expect(namespaces.filter(namespace => !Stamp.has(namespace)).length).toBe(0);
        });`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot")).toMatchObject(endOfCompiledTestRun(1));
  },
  120_000,
);

test.concurrent(
  "import() on a thread finds the constants of an unfinished module uninitialized",
  () =>
    expectCompiledRaceToPrint(
      {
        "main.mjs": `import { count } from "./constants.mjs"; console.log(count);`,
        "helpers.cjs": helpers,
        "constants.mjs": `
          import { until } from "./helpers.cjs";
          new Thread(() => import("./reader.mjs"));
          until("read");
          export const count = 5, label = "text";
          const hidden = 7;
          export function readHidden() { return hidden; }`,
        "reader.mjs": `
          import { count, label, readHidden } from "./constants.mjs";
          import { outcome, signal } from "./helpers.cjs";
          console.log(outcome(() => count), outcome(() => label.length), outcome(readHidden));
          signal("read");`,
      },
      "ReferenceError ReferenceError ReferenceError\n5\n",
    ),
  120_000,
);

test.concurrent.each(["an import", "its root"])(
  "a link throws if %s is half linked by a thread that waits for it",
  async which => {
    using own = tempDir("threads-half-linked", {
      "helpers.cjs": helpers,
      "main.cjs": `
        const { signal, until } = require("./helpers.cjs");
        const load = path => { try { return require(path).value; } catch (error) { return error.message; } };
        require("./lists-exports.mjs");
        let ofRoot;
        Object.defineProperties(require("node:fs"), {
          ReadStream: { get: () => (signal("link"), until("outer"), require("./outer.cjs"), ${which === "its root"} && (ofRoot = load("./second.mjs")), 1) },
          WriteStream: { get: () => (until("done"), 1) },
        });
        const thread = new Thread(() => (until("link"), load("./outer.cjs")));
        const ofBoth = load("./both.mjs");
        signal("done");
        console.log(${which === "its root" ? "ofRoot" : "ofBoth"}, thread.join());`,
      "lists-exports.mjs": `import "node:fs";`,
      "outer.cjs": `require("./helpers.cjs").signal("outer"); exports.value = require("./above.mjs").value;`,
      "above.mjs": `export { value } from "./second.mjs";`,
      "both.mjs": `import "./first.mjs"; export { value } from "./second.mjs";`,
      "first.mjs": `import { ReadStream } from "node:fs"; export var value = ReadStream;`,
      "second.mjs": `import { WriteStream } from "node:fs"; export var value = WriteStream;`,
    });
    expect(await run(bunExe(), "--useJSThreads", join(String(own), "main.cjs"))).toEqual({
      stdout: "Cannot load a module that another thread is still linking 1",
      stderr: "",
      exitCode: 0,
    });
  },
  120_000,
);

const cyclesOfDeferredImports: [name: string, files: Record<string, string>, expected: string][] = [
  [
    "the thread that reads the namespace stops waiting, not the one that imports",
    {
      "main.mjs": `
        const thread = new Thread(() => require("./imports.mjs").copy);
        until("slow");
        console.log(require("./defers.mjs").read, thread.join());`,
      "defers.mjs": `import defer * as it from "./imports.mjs"; signal("reads"); export var read = outcome(() => it.copy), value = Number("1");`,
      "imports.mjs": `import "./slow.mjs"; import { value } from "./defers.mjs"; export const copy = value;`,
      "slow.mjs": `signal("slow"); until("reads"); letOthersBlock();`,
    },
    "TypeError 1",
  ],
  [
    "a module whose read has failed is finished",
    {
      "main.mjs": `
        new Thread(() => (until("slow"), require("./other.mjs")));
        console.log(require("./root.mjs").copy);`,
      "root.mjs": `import "./defers.mjs"; import "./slow.mjs"; import { value } from "./other.mjs"; export const copy = value;`,
      "defers.mjs": `import defer * as root from "./root.mjs"; globalThis.read = outcome(() => root.copy);`,
      "slow.mjs": `signal("slow"); until("entered"); letOthersBlock();`,
      "other.mjs": `import "./enters.mjs"; import "./defers.mjs"; export var value = Number("1");`,
      "enters.mjs": `signal("entered");`,
    },
    "1",
  ],
  [
    "an importer of a smaller cycle does not wait for what that defers",
    {
      "main.mjs": `
        new Thread(() => (until("first"), require("./other.mjs")));
        console.log(require("./root.mjs").copy);`,
      "root.mjs": `import "./first.mjs"; import "./slow.mjs"; import { value } from "./other.mjs"; export const copy = value;`,
      "first.mjs": `signal("first"); until("entered");`,
      "slow.mjs": `import "./member.mjs"; signal("slow"); letOthersBlock();`,
      "member.mjs": `import defer * as root from "./root.mjs"; import "./slow.mjs"; export { root };`,
      "other.mjs": `import "./enters.mjs"; import "./member.mjs"; export var value = Number("1");`,
      "enters.mjs": `signal("entered"); until("slow");`,
    },
    "1",
  ],
  [
    "one thread evaluates all of it if it has top-level awaits",
    {
      "main.mjs": `
        new Thread(() => import("./x.mjs"));
        until("x");
        signal("asks");
        console.log((await import("./y.mjs")).it.get());`,
      "x.mjs": `import "./slow.mjs"; import defer * as it from "./awaits-y.mjs"; export { it }; export var value = Number("1");`,
      "y.mjs": `import "./slower.mjs"; import defer * as it from "./awaits-x.mjs"; export { it };`,
      "awaits-x.mjs": `import { value } from "./x.mjs"; await 0; export const get = () => value;`,
      "awaits-y.mjs": `import "./y.mjs"; await Bun.sleep(20);`,
      "slow.mjs": `signal("x"); until("asks"); letOthersBlock();`,
      "slower.mjs": `letOthersBlock(); letOthersBlock();`,
    },
    "1",
  ],
  [
    "an importer waits for a member that has had its turn",
    {
      "main.mjs": `
        new Thread(() => import("./root.mjs"));
        until("slow");
        signal("asks");
        console.log((await import("./other.mjs")).copy);`,
      "root.mjs": `import "./member.mjs"; import "./slow.mjs";`,
      "member.mjs": `import defer * as it from "./between.mjs"; export { it }; export var value = Number("1");`,
      "between.mjs": `import "./awaits.mjs";`,
      "awaits.mjs": `import "./root.mjs"; await 0;`,
      "slow.mjs": `signal("slow"); until("asks"); letOthersBlock();`,
      "other.mjs": `import { value } from "./member.mjs"; export const copy = value;`,
    },
    "1",
  ],
  [
    "require() does not return such a member before it has run",
    {
      "main.mjs": `
        globalThis.gate = Promise.withResolvers();
        new Thread(() => import("./root.mjs"));
        until("slow");
        signal("asks");
        console.log(outcome(() => require("./member.mjs").value));
        gate.resolve();`,
      "root.mjs": `import "./member.mjs"; import "./slow.mjs";`,
      "member.mjs": `import defer * as it from "./between.mjs"; export { it }; export var value = Number("1");`,
      "between.mjs": `import "./awaits.mjs";`,
      "awaits.mjs": `import "./root.mjs"; await gate.promise;`,
      "slow.mjs": `signal("slow"); until("asks"); letOthersBlock();`,
    },
    "TypeError",
  ],
];

test.concurrent.each(cyclesOfDeferredImports)(
  "in a cycle that import defer closes, %s",
  async (_, files, stdout) => {
    const prelude = `import { letOthersBlock, outcome, signal, until } from "./helpers.cjs";`;
    using own = tempDir("threads-deferred-cycle", {
      ...Object.fromEntries(Object.entries(files).map(([name, text]) => [name, prelude + text])),
      "helpers.cjs": helpers,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(own), name));
    expect(await run(bunExe(), "compile", main, "--outfile", outfile)).toMatchObject({ exitCode: 0 });
    const expected = { stdout, stderr: "", exitCode: 0 };
    expect([await run(bunExe(), "--useJSThreads", main), await run(outfile)]).toEqual([expected, expected]);
  },
  120_000,
);

test.concurrent(
  "threads wait for the rest of a cycle of compiled modules and code from disk",
  async () => {
    using own = tempDir("threads-mixed-cycle", {
      "helpers.cjs": helpers,
      "main.mjs": `
        import { inParallel, letOthersBlock, signal, until } from "./helpers.cjs";
        globalThis.inRoot = () => (signal("root"), until("all", 4), letOthersBlock());
        new Thread(() => require("package/root.mjs"));
        until("root");
        const loads = [() => require("./member.mjs"), () => import("./member.mjs"), () => require("./other.mjs"), () => import("./other.mjs")];
        console.log((await Promise.all(inParallel(async i => (await loads[i]()).get()))).join());`,
      "member.mjs": `import { value } from "package/root.mjs"; export const get = () => value;`,
      "other.mjs": `import * as member from "./member.mjs"; const copy = member.get(); export const get = () => copy;`,
      "node_modules/package/root.mjs": `import "../../member.mjs"; inRoot(); export var value = 1;`,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(own), name));
    if (await compileWithPackagesOnDisk(main, outfile, "--compile-in-place"))
      expect(await run(outfile)).toEqual({ stdout: "1,1,1,1", stderr: "", exitCode: 0 });
  },
  120_000,
);

const awaiting = Array.from({ length: 12 }, (_, index) => `./awaits${index}.mjs`);
const defersBetween = `import defer * as it from "./between.mjs"; export { it };`;
const restOfRoot = `import "./slow.mjs"; export var value = Number("1");`;

test.concurrent.each<[name: string, files: Record<string, string>]>([
  ["an import", {}],
  [
    "the use of a deferred namespace",
    { "late.mjs": `import defer * as it from "./importer.mjs"; export var copy = it.copy;` },
  ],
  [
    "an import of a cycle whose member has had its turn",
    { "root.mjs": `import "./member.mjs"; ${restOfRoot}`, "member.mjs": `import "./root.mjs"; ${defersBetween}` },
  ],
])(
  "what another thread's import defer has evaluated is protected until its cycle ends, for %s",
  async (_, files) => {
    const awaits = `import { x } from "./mocked.mjs"; globalThis.x = x; await inAwaits();`;
    using tests = tempDir("threads-deferred-mock", {
      "helpers.cjs": helpers,
      "main.test.mjs": `
        import { heapStats } from "bun:jsc";
        import { expect, test, vi } from "bun:test";
        import { letOthersBlock, signal, until } from "./helpers.cjs";
        test("load", async () => {
          let started = 0;
          const [gate, allAwait] = [Promise.withResolvers(), Promise.withResolvers()];
          globalThis.inAwaits = () => (++started === ${awaiting.length} && allAwait.resolve(), gate.promise);
          globalThis.inSlow = () => (signal("slow"), until("asks"), letOthersBlock());
          const importAll = () => Promise.all([${awaiting.map(path => `import("${path}")`)}]).then(() => {});
          const nextTask = () => new Promise(setImmediate);

          vi.doMock("./mocked.mjs", () => ({ x: -1 }));
          const first = importAll();
          await allAwait.promise;
          await nextTask();
          const thread = new Thread(async () => (await import("./root.mjs")).value);
          await new Thread(() => until("slow")).asyncJoin();
          gate.resolve();
          await first;
          for (let x = 0; x < 3; x++) {
            vi.doMock("./mocked.mjs", () => ({ x }));
            await importAll();
            await nextTask();
            Bun.gc(true);
          }
          const protectedInLoad = heapStats().protectedObjectTypeCounts.CompiledModuleRecord;
          signal("asks");
          expect([(await import("./late.mjs")).copy, await thread.asyncJoin()]).toEqual([1, 1]);
          expect(protectedInLoad).toBeGreaterThanOrEqual(${awaiting.length});
          expect(heapStats().protectedObjectTypeCounts).not.toHaveProperty("CompiledModuleRecord");
        }, 60_000);`,
      ...Object.fromEntries(awaiting.map(path => [path, awaits])),
      "mocked.mjs": `export var x = Number("1");`,
      "between.mjs": awaiting.map(path => `import "${path}";`).join(""),
      "root.mjs": defersBetween + restOfRoot,
      "slow.mjs": `inSlow(); export {};`,
      "importer.mjs": `import { value } from "./root.mjs"; export var copy = value;`,
      "late.mjs": `import * as it from "./importer.mjs"; export var copy = it.copy;`,
      ...files,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads")).toMatchObject(
      endOfCompiledTestRun(1),
    );
  },
  120_000,
);

const aboveMock = (imports: string, awaits: string, read: string) =>
  `${imports} spin(); ${awaits} export var value = spin(); export const get = () => ${read};`;
const importsA = `import * as a from "./a.mjs";`;
const importsB = `import * as b from "./b.mjs";`;
const importsMocked = `import { x } from "./mocked.mjs"; globalThis.x = x;`;

test.concurrent.each([
  ["a top-level await", aboveMock(importsB, "", "b.value"), aboveMock(importsMocked, "await 0;", "1")],
  ["a cycle", aboveMock(importsB, "", "b.value"), aboveMock(importsA + importsMocked, "", "a.value")],
  [
    "a cycle of top-level awaits",
    aboveMock(importsB, "await 0;", "b.value"),
    aboveMock(importsA + importsMocked, "await 0;", "a.value"),
  ],
])(
  "threads import %s above a module that the main thread mocks again and again",
  async (_, a, b) => {
    using tests = tempDir("threads-compiled-mock-race", {
      "main.test.mjs": `
        import { expect, test, vi } from "bun:test";
        const counts = new Int32Array(2);
        globalThis.spin = () => {
          Atomics.add(counts, 1, 1);
          for (const end = performance.now() + 0.1; performance.now() < end; );
          return 1;
        };
        test("race", async () => {
          const seen = new Set();
          const load = async turn => {
            for (let steps = turn % 9; steps--; ) await 0;
            const it = await (turn & 1 ? import("./a.mjs") : import("./b.mjs"));
            seen.add(it.value).add(it.get());
          };
          const work = async turn => {
            do await load(turn++);
            while (!Atomics.load(counts, 0));
          };
          vi.doMock("./mocked.mjs", () => ({ x: -1 }));
          await load(1);
          const threads = [1, 2, 3].map(turn => new Thread(() => work(turn)));
          try {
            for (let x = 0; x < 300; x++) {
              vi.doMock("./mocked.mjs", () => ({ x }));
              await load(x);
            }
          } finally {
            Atomics.store(counts, 0, 1);
          }
          await Promise.all(threads.map(thread => thread.asyncJoin()));
          expect({ seen: [...seen], spins: counts[1] }).toEqual({ seen: [1], spins: 4 });
        }, 60_000);`,
      "a.mjs": a,
      "b.mjs": b,
      "mocked.mjs": `export var x = Number("1");`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads")).toMatchObject(
      endOfCompiledTestRun(1),
    );
  },
  120_000,
);

const needsFlag = `TypeError: Cannot start a thread, because this test run can mock modules. Run "bun test --aot --useJSThreads --isolate"`;
const startsThread = `export function start() { try { return new Thread(() => "started").join(); } catch (error) { return String(error); } }`;
const startsInWorker = {
  "start.mjs": `export const start = () => new Promise((onmessage, onerror) => Object.assign(new Worker(new URL("./worker.mjs", import.meta.url)), { onmessage, onerror })).then(it => it.data);`,
  "worker.mjs": `${startsThread} postMessage(start());`,
};
const modelsOfForum = {
  "models.mjs": `export class Thread { title = "a model"; }`,
  "start.mjs": `import * as models from "./models.mjs"; Object.assign(globalThis, models); export const start = () => new Thread().title;`,
};

test.concurrent.each<[name: string, flags: string[], files: Record<string, string>, started: string, copy: number]>([
  ["refuses to start a thread", [], {}, needsFlag, 3],
  ["refuses to start a thread under --isolate", ["--isolate"], {}, needsFlag, 3],
  ["refuses to start a thread in a Worker", [], startsInWorker, needsFlag, 3],
  ["starts threads and runs importers once with --useJSThreads", ["--useJSThreads"], {}, "started", 2],
  ["runs importers again if Thread is a global model of the program", [], modelsOfForum, "a model", 3],
])(
  "a compiled test run with module mocks %s",
  async (_, flags, files, started, copy) => {
    using tests = tempDir("threads-compiled-mock-importer", {
      "main.test.mjs": `
        import { expect, test, vi } from "bun:test";
        import { start } from "./start.mjs";
        test("mock", async () => {
          const seen = [await start()];
          for (const x of [2, 3]) {
            vi.doMock("./mocked.mjs", () => ({ x }));
            const it = await import("./importer.mjs");
            seen.push([it.copy, it.get()]);
          }
          expect(seen).toEqual([${JSON.stringify(started)}, [2, 2], [${copy}, 3]]);
        }, 60_000);`,
      "importer.mjs": `import { x } from "./mocked.mjs"; export const copy = x, get = () => x;`,
      "mocked.mjs": `export var x = Number("1");`,
      "start.mjs": startsThread,
      ...files,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", ...flags)).toMatchObject(endOfCompiledTestRun(1));
  },
  120_000,
);

test.concurrent(
  "a compiled test run that spies and resets modules starts threads without a flag",
  async () => {
    const file = `
      import { expect, test, vi } from "bun:test";
      import * as it from "./start.mjs";
      test("start", async () => {
        vi.spyOn(it, "start");
        vi.resetModules();
        expect([it.start(), (await import("./start.mjs")).start()]).toEqual(["started", "started"]);
      }, 60_000);`;
    using tests = tempDir("threads-compiled-no-mocks", {
      "a.test.mjs": file,
      "b.test.mjs": file,
      "start.mjs": startsThread,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot")).toMatchObject(endOfCompiledTestRun(2));
  },
  120_000,
);

const mocksWithTwo = `vi.doMock("./mocked.mjs", () => ({ x: 2 }));`;
test.concurrent.each([
  ["awaits it in the factory of a mock", `vi.doMock("./mocked.mjs", async () => (await pause(), { x: 2 }));`],
  ["awaits it at the top level", `vi.doUnmock("./mocked.mjs");`],
  ["joins it", `${mocksWithTwo} globalThis.inBody = () => (signal("loading"), thread.join());`],
  ["polls for it", `${mocksWithTwo} globalThis.inBody = () => (signal("loading"), poll());`],
])(
  "a thread's require() returns its own module if a load after resetModules() %s",
  async (_, change) => {
    using tests = tempDir("threads-compiled-reset-in-require", {
      "helpers.cjs": helpers,
      "main.test.mjs": `
        import { expect, test, vi } from "bun:test";
        import { signal, until } from "./helpers.cjs";
        test("reset", async () => {
          globalThis.inBody = () => {};
          vi.doMock("./mocked.mjs", () => ({ x: 1 }));
          await import("./importer.mjs");
          vi.resetModules();
          globalThis.inBody = () => (signal("body"), until("loading"));
          const done = new Int32Array(1);
          const thread = new Thread(() => {
            try { return require("./importer.mjs").copy; } catch (error) { return error.message; } finally { Atomics.store(done, 0, 1); }
          });
          until("body");

          globalThis.pause = () => (signal("loading"), thread.asyncJoin());
          const poll = () => {
            for (const deadline = Date.now() + 20_000; !Atomics.load(done, 0); Bun.sleepSync(1)) {
              if (Date.now() > deadline) throw new Error("require() has not returned");
            }
          };
          vi.resetModules();
          ${change}
          expect([(await import("./importer.mjs")).copy, await thread.asyncJoin()]).toEqual([2, 1]);
        }, 60_000);`,
      "importer.mjs": `import { x } from "./mocked.mjs"; const before = x; inBody(); export var copy = before;`,
      "mocked.mjs": `await pause(); export var x = Number("2");`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads")).toMatchObject(
      endOfCompiledTestRun(1),
    );
  },
  120_000,
);

test.concurrent(
  "the main thread's require() returns its own module if a thread is loading the file again",
  async () => {
    using tests = tempDir("threads-compiled-reset-in-main-require", {
      "helpers.cjs": helpers,
      "main.test.mjs": `
        import { expect, test, vi } from "bun:test";
        import { signal, until } from "./helpers.cjs";
        test("reset", async () => {
          globalThis.inBody = () => {};
          vi.doMock("./mocked.mjs", () => ({ x: 1 }));
          await import("./importer.mjs");
          vi.resetModules();
          const thread = new Thread(async () => (until("reset"), (await import("./importer.mjs")).copy));
          globalThis.inBody = () => {
            globalThis.inBody = () => {};
            vi.resetModules();
            vi.doMock("./mocked.mjs", () => (signal("loading"), until("required"), { x: 2 }));
            signal("reset");
            until("loading");
          };
          let required;
          try { required = require("./importer.mjs").copy; } finally { signal("required"); }
          expect([required, await thread.asyncJoin()]).toEqual([1, 2]);
        }, 60_000);`,
      "importer.mjs": `import { x } from "./mocked.mjs"; export var copy = x; inBody();`,
      "mocked.mjs": `export var x = Number("0");`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads")).toMatchObject(
      endOfCompiledTestRun(1),
    );
  },
  120_000,
);

test.concurrent(
  "each run of a test file that only names Thread keeps its own imports",
  async () => {
    using tests = tempDir("threads-compiled-rerun", {
      "main.test.mjs": `
        import { expect, test } from "bun:test";
        import { count } from "./counter.mjs";
        globalThis.Base = globalThis.Thread || Object;
        test("run", () => {
          const readers = (globalThis.readers ??= []);
          readers.push(() => count);
          delete require.cache[require.resolve("./counter.mjs")];
          expect(readers.map(read => read())).toEqual([1, 2].slice(0, readers.length));
        });`,
      "counter.mjs": `export const count = (globalThis.loads = (globalThis.loads ?? 0) + 1);`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--rerun-each=2")).toMatchObject(
      endOfCompiledTestRun(2),
    );
  },
  120_000,
);

test.concurrent(
  "after resetModules(), a thread can require() the asynchronous cycle that has started it",
  async () => {
    using tests = tempDir("threads-compiled-reset-async-cycle", {
      "main.test.mjs": `
        import { expect, test, vi } from "bun:test";
        test("cycle", async () => {
          vi.doMock("./mocked.mjs", () => ({ x: 1 }));
          globalThis.inBody = () => {};
          await import("./root.mjs");
          vi.resetModules();
          const read = () => [require("./member.mjs").early, require("./root.mjs").hoisted()];
          globalThis.inBody = async () => [new Thread(read).join(), await new Thread(read).asyncJoin()];
          expect((await import("./root.mjs")).seen).toEqual([[1, 2], [1, 2]]);
        }, 60_000);`,
      "root.mjs": `export { seen } from "./member.mjs"; export function hoisted() { return 2; }`,
      "member.mjs": `import "./root.mjs"; import { x } from "./mocked.mjs"; export var early = x; await 0; export var seen = await inBody();`,
      "mocked.mjs": `export var x = Number("0");`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads")).toMatchObject(
      endOfCompiledTestRun(1),
    );
  },
  120_000,
);

test.concurrent(
  "a thread and a compiled CommonJS file share a dependency that makes the loader catch up",
  async () => {
    using own = tempDir("threads-loader-catches-up", {
      "helpers.cjs": helpers,
      "main.mjs": `
        import { letOthersBlock, signal, until } from "./helpers.cjs";
        import { AsyncLocalStorage } from "node:async_hooks";
        const storage = (globalThis.storage = new AsyncLocalStorage());
        const ways = { tick: () => process.nextTick, context: () => storage.enterWith("leaked"), import: () => import("./other.mjs") };
        let thread;
        globalThis.start = () => ((thread ??= new Thread(() => require("package/first.cjs"))), until("first"));
        globalThis.inFirst = () => (signal("first"), letOthersBlock());
        globalThis.inShared = () => (letOthersBlock(), letOthersBlock(), ways[process.argv[3]]());
        if (process.argv[2] === "before") start();
        const { first, second, bystander } = await import("./root.mjs");
        console.log(first.value, second.value, bystander.store, first === thread.join());`,
      "root.mjs": `
        export { default as first } from "package/first.cjs";
        export { default as bystander } from "package/bystander.cjs";
        export { default as second } from "./second.cjs";`,
      "other.mjs": `import "package/other.mjs";`,
      "second.cjs": `start(); exports.value = require("package/shared.cjs").value + 1;`,
      "node_modules/package/other.mjs": `export {};`,
      "node_modules/package/bystander.cjs": `exports.store = storage.getStore() ?? "none";`,
      "node_modules/package/first.cjs": `inFirst(); module.exports = { value: require("./shared.cjs").value };`,
      "node_modules/package/shared.cjs": `inShared(); exports.value = 1;`,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(own), name));
    if (!(await compileWithPackagesOnDisk(main, outfile))) return;
    async function output(...args: string[]) {
      await using proc = Bun.spawn({
        cmd: [outfile, ...args],
        cwd: String(own),
        env: envWithoutFalseLeak,
        stderr: "pipe",
      });
      return await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    }
    const outputs = ["before", "inside"].flatMap(start => [output(start, "tick"), output(start, "context")]);
    // "inside" with "import" gives unfinished exports: a limit in docs/runtime/threads.mdx.
    outputs.push(output("before", "import"));
    expect(await Promise.all(outputs)).toEqual(outputs.map(() => ["1 2 none true\n", "", 0]));
  },
  120_000,
);

test.concurrent(
  "code that runs during a link waits for a module whose thread is waiting to link",
  async () => {
    using own = tempDir("threads-code-in-link", {
      "helpers.cjs": helpers,
      "main.mjs": `
        import { letOthersBlock, signal, until } from "./helpers.cjs";
        const [how, first] = process.argv.slice(2);
        const loads = [() => require("package/outer.cjs").value];
        if (how.endsWith("chain")) loads.push(() => require("package/outermost.cjs").value);
        // There is one carrier, so the new thread runs when this one has blocked.
        const passTurnOnceBlocked = () => new Thread(() => signal("turn"));
        globalThis.beforeLink = first === "thread" ? passTurnOnceBlocked : () => (signal("turn"), until("asks"), letOthersBlock());
        globalThis.passTurnOnceBlocked = passTurnOnceBlocked;
        globalThis.inLink = () => {
          signal("turn");
          until("turn", loads.length + 1);
          signal("asks");
          console.log(loads.at(-1)());
        };
        globalThis.compilesBetween = () => import("./between.mjs");

        // The file runs in a link if it is imported behind another import, before the first thread starts.
        if (how === "getter" || how.startsWith("overlap")) require("package/getter.cjs"), import("package/reader.mjs");
        else if (how === "below disk") import("./requirer.mjs"), import("./file.cjs");
        else import("./earlier.mjs"), import("./file.cjs");
        loads.forEach((load, index) => new Thread(() => (until("turn", index + 1), console.log(load()))));`,
      "earlier.mjs": `export {};`,
      "requirer.mjs": `require("package/importer.mjs"); export {};`,
      "between.mjs": `import "./file.cjs";`,
      "file.cjs": `exports.value = inLink();`,
      "node_modules/package/importer.mjs": `import "../../between.mjs";`,
      "node_modules/package/reader.mjs": `import { ReadStream as value } from "node:fs"; export default value;`,
      // Only the getters that a built-in module has by itself are left for the link to call.
      "node_modules/package/getter.cjs": `require("./lists-exports.mjs"); Object.defineProperty(require("node:fs"), "ReadStream", { get: inLink });`,
      "node_modules/package/lists-exports.mjs": `import "node:fs";`,
      "node_modules/package/outermost.cjs": `passTurnOnceBlocked(); exports.value = require("./outer.cjs").value;`,
      "node_modules/package/outer.cjs": `
        beforeLink();
        exports.value = require(process.argv[2].startsWith("overlap") ? "./above-reader.mjs" : "./lib.mjs").value;`,
      "node_modules/package/above-reader.mjs": `import "./reader.mjs"; export var value = 1;`,
      "node_modules/package/lib.mjs": `export var value = 1;`,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(own), name));
    const oneCarrier = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
    const env = { ...envWithoutFalseLeak, ...oneCarrier, BUN_JSC_jsThreadTimeSlice: "1000000000" };
    async function expectOutputs(command: string[], outputs: Record<string, string>) {
      for (const [how, stdout] of Object.entries(outputs)) {
        for (const first of ["thread", "main"]) {
          await using proc = Bun.spawn({ cmd: [...command, how, first], cwd: String(own), env, stderr: "pipe" });
          const result = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
          expect([how, first, ...result]).toEqual([how, first, stdout, "", 0]);
        }
      }
    }
    // With an overlap the cycle is real: the thread needs the module that is being linked.
    const ofGetters = { "getter": "1\n1\n", "overlap": "undefined\n1\n", "overlap in a chain": "undefined\n1\n1\n" };
    await expectOutputs([bunExe(), "--useJSThreads", main], ofGetters);
    if (await compileWithPackagesOnDisk(main, outfile, "--compile-in-place"))
      await expectOutputs([outfile], { "file": "1\n1\n", "below disk": "1\n1\n", "chain": "1\n1\n1\n", ...ofGetters });
  },
  120_000,
);

const behindAwait = {
  "helpers.cjs": helpers,
  "gate.mjs": `export const gate = Promise.withResolvers();
    export const open = () => new Thread(() => (gate.resolve(), new Promise(setImmediate))).join();`,
  "first.mjs": `import { gate } from "./gate.mjs"; await gate.promise;`,
  "early.mjs": `import "./first.mjs"; globalThis.early = true;`,
  "slow.mjs": `import "./first.mjs"; import { letOthersBlock, signal } from "./helpers.cjs"; signal("slow"); letOthersBlock();`,
  "start.mjs": `import { gate } from "./gate.mjs"; import { until } from "./helpers.cjs";
    new Thread(() => (setImmediate(gate.resolve), import("./slow.mjs")));
    until("slow");`,
  "index.mjs": `export * from "./base.mjs"; export * from "./derived.mjs";`,
  "base.mjs": `import "./first.mjs"; export class Base { x = 1; }`,
  "derived.mjs": `import "./first.mjs"; import { Base } from "./index.mjs"; export class Derived extends Base {}`,
  "requires.mjs": `import { open } from "./gate.mjs"; setImmediate(() => { open(); try { require("./derived.mjs"); } catch {} });`,
  "opens.mjs": `import { open } from "./gate.mjs"; open();`,
  "lazy.mjs": `export { Derived } from "./derived.mjs";`,
  "defers-member.mjs": `import defer * as lazy from "./lazy.mjs"; new lazy.Derived();`,
  "defers-base.mjs": `import defer * as base from "./base.mjs"; new base.Base();`,
};

test.concurrent.each([
  ["a barrel file is imported meanwhile", "early slow base start", true],
  ["a member of a barrel file's cycle is required", "requires", true],
  ["a deferred module imports such a member", "index opens defers-member", true],
  // A compiled program throws here.
  ["a deferred module is ready", "early slow base start defers-base", false],
])(
  "modules run after their dependencies if a thread ends their await and %s",
  async (_, imports, isAlsoCompiled) => {
    using own = tempDir("threads-behind-await", {
      ...behindAwait,
      "main.mjs": `${imports.replace(/\S+/g, `import "./$&.mjs";`)} import { Derived } from "./index.mjs"; console.log(new Derived().x);`,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(own), name));
    const expected = { stdout: "1", stderr: "", exitCode: 0 };
    expect(await run(bunExe(), "--useJSThreads", main)).toEqual(expected);
    if (!isAlsoCompiled) return;
    expect(await run(bunExe(), "compile", main, "--outfile", outfile)).toMatchObject({ exitCode: 0 });
    expect(await run(outfile)).toEqual(expected);
  },
  120_000,
);

test.concurrent(
  "members that are not compiled in throw if another thread has loaded their module by an unknown name",
  async () => {
    using own = tempDir("threads-unknown-name", {
      "main.mjs": `const found = new Thread(() => require(String.fromCharCode(98, 117, 110))).join();
        let thrown = 0;
        for (const key of Object.getOwnPropertyNames(found)) try { found[key]; } catch { thrown++; }
        console.log(thrown > 0);`,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(own), name));
    expect(await run(bunExe(), "compile", main, "--outfile", outfile)).toMatchObject({ exitCode: 0 });
    expect(await run(outfile)).toEqual({ stdout: "true", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "import() on a thread finds the CommonJS file that started the thread unfinished",
  () =>
    expectCompiledRaceToPrint(
      {
        "main.mjs": `
          globalThis.load = () => import("./user.cjs");
          const { default: lib } = await import("./lib.cjs");
          console.log(lib.seen, lib.late());`,
        "lib.cjs": `
          const result = {};
          new Thread(async () => { result.seen = (await load()).default.seen; }).join();
          exports.seen = result.seen;
          exports.late = () => 1;
          exports.point = { x: 1 };`,
        "user.cjs": `const lib = require("./lib.cjs"); exports.seen = typeof lib.late + " " + lib.point?.x;`,
      },
      "undefined undefined 1\n",
    ),
  120_000,
);

test.concurrent(
  "threads wait for a bundled module that runs no code of others",
  () => {
    const stores = Array.from({ length: 12 }, (_, i) => `exports.point${i} = { x: 1 };`).join(" ");
    return expectCompiledRaceToPrint(
      {
        "main.mjs": `
          var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);
          ${attempts.map(i => `var load${i} = __commonJS(exports => { ${stores} });`).join("\n")}
          const gate = { arrived: 0 };
          function meet(round) {
            Atomics.add(gate, "arrived", 1);
            for (let spins = 0; spins < 100_000 && Atomics.load(gate, "arrived") < 3 * (round + 1); spins++);
          }
          const sum = () => ${attempts.map(i => `(meet(${i}), load${i}().point11.x)`).join(" + ")};
          const threads = [new Thread(sum), new Thread(sum)];
          console.log([sum(), ...threads.map(thread => thread.join())].join());`,
      },
      Array(3).fill(attempts.length).join() + "\n",
    );
  },
  120_000,
);
