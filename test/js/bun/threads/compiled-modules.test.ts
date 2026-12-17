import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { commandsIn, helpers, many } from "./compiled-modules";
import { expectCompiledRaceToPrint } from "./schedules";

const four = <T>(value: T) => [value, value, value, value];
const cycle = isDebug || isASAN ? 200 : 3000;
// The time to compile it grows faster than its square.
const commonJSCycle = Math.min(cycle, 1000);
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
        new Thread(() => import("./lib.mjs"));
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
const { run } = commandsIn(() => dir);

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
  const opensStream = {
    ...begunByThread,
    "config.mjs": `${begunByThread["config.mjs"]} export const stream = new ReadableStream();`,
  };
  const usesBoth = `log(outcome(() => (stream.getReader(), "stream"))); log(outcome(() => (process.chdir("."), "chdir")));`;
  const allOnMain = ["config", "app", "entry"];
  const allOnThread = ["config on 1", "app on 1", "entry on 1"];
  const backOnMain = ["config on 1", "app", "entry"];

  test.each<[string, Record<string, string>, string[]]>([
    ["stay on the main thread if a Thread settles it", { ...settledByThread, ...withStatement }, allOnMain],
    ["run on the Thread that began it", { ...begunByThread, ...withStatement }, allOnThread],
    [
      "stay on the main thread after import(), if a Thread settles it",
      { ...settledByThread, ...withImportCalls },
      allOnMain,
    ],
    [
      "stay on the main thread after import(), if a Thread began it",
      { ...begunByThread, ...withImportCalls },
      backOnMain,
    ],
    [
      "stay on the main thread with asyncJoin()",
      { "config.mjs": `await new Thread(() => until("waiting")).asyncJoin(); log("config");`, ...withStatement },
      allOnMain,
    ],
    [
      "can use what the module opened on the Thread, but not the APIs of the main thread",
      {
        ...opensStream,
        "main.mjs": `import "./start.mjs"; import { stream } from "./config.mjs"; import "./last.mjs"; ${usesBoth}`,
      },
      ["config on 1", "stream on 1", "ConcurrentAccessError on 1"],
    ],
    [
      "can use the APIs of the main thread after import(), but not what the module opened on the Thread",
      {
        ...opensStream,
        "main.mjs": `import "./start.mjs"; import "./last.mjs"; const { stream } = await import("./config.mjs"); ${usesBoth}`,
      },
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

const behindAwait = {
  "helpers.cjs": helpers,
  "gate.mjs": `export const gate = Promise.withResolvers();
    export const open = () => (gate.resolve(), globalThis.beginner.join());`,
  "begins.mjs": `import "./gate.mjs"; import { until } from "./helpers.cjs";
    globalThis.beginner = new Thread(() => import("./first.mjs"));
    until("begun");`,
  "first.mjs": `import { gate } from "./gate.mjs"; import { signal } from "./helpers.cjs"; setImmediate(signal, "begun"); await gate.promise;`,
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
      "main.mjs": `import "./begins.mjs"; ${imports.replace(/\S+/g, `import "./$&.mjs";`)} import { Derived } from "./index.mjs"; console.log(new Derived().x);`,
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

test.concurrent(
  "threads that import the source of a WebAssembly file at once get the same module",
  () => {
    const names = Array.from({ length: 300 }, (_, i) => `file${i}.wasm`);
    // A custom section tells the files apart.
    const bytes = (name: string) => `\0asm\x01\0\0\0\0${String.fromCharCode(name.length + 1, name.length)}${name}`;
    return expectCompiledRaceToPrint(
      {
        "main.mjs": `
          const literals = [${names.map(name => `() => import.source("./${name}")`)}];
          const computed = i => import.source(JSON.parse('"./file' + i + '.wasm"'));
          const gate = new Int32Array(new SharedArrayBuffer(8));
          async function loadAll(load) {
            const modules = [];
            for (let i = 0; i < literals.length; i++) {
              // Waiting keeps the threads on one file on a busy machine, and spinning lines them up.
              Atomics.add(gate, 0, 1);
              Atomics.notify(gate, 0);
              for (let seen; (seen = Atomics.load(gate, 0)) < 4 * (i + 1); ) Atomics.wait(gate, 0, seen);
              Atomics.add(gate, 1, 1);
              for (let spins = 0; spins < 100_000 && Atomics.load(gate, 1) < 4 * (i + 1); spins++);
              modules.push(await load(i).catch(error => error.code));
            }
            return modules;
          }
          const threads = [i => literals[i](), computed, computed].map(load => new Thread(loadAll, load));
          const lists = [await loadAll(computed), ...(await Promise.all(threads.map(thread => thread.asyncJoin())))];
          const all = [...new Set(lists.flat())];
          console.log(String(all.length), all.filter(it => !(it instanceof WebAssembly.Module)).join() || "modules");`,
        ...Object.fromEntries(names.map(name => [name, bytes(name)])),
      },
      `${names.length} modules\n`,
    );
  },
  120_000,
);
