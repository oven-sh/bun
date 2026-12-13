import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { endOfCompiledTestRun } from "./compiled-test-run";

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
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--isolate")).toMatchObject(endOfCompiledTestRun(2));
  },
  120_000,
);

test.concurrent(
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
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--isolate")).toMatchObject(endOfCompiledTestRun(3));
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
    const flags = ["--aot-allow-code-from-disk", "--external", "package/*", "--outfile", outfile];
    expect(await run(bunExe(), "compile", join(String(own), "main.mjs"), ...flags)).toMatchObject({ exitCode: 0 });
    await using proc = Bun.spawn({ cmd: [outfile], cwd: String(own), env: bunEnv, stderr: "pipe" });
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

test.concurrent.each(["file", "sibling"])(
  "a module does not run inside a file that it imports and that a thread waits for: the %s can require it",
  async requirer => {
    const untaken = `if (globalThis.never) require("./root.mjs");`;
    const importer = `${requirer === "sibling" ? `import "./sibling.cjs";` : ""} import * as file from "./file.cjs"; export const seen = file.late;`;
    using own = tempDir("threads-compiled-inside", {
      "helpers.cjs": helpers,
      "main.cjs": `
        const { signal, until } = require("./helpers.cjs");
        const thread = new Thread(() => (until("runs"), signal("asks"), require("./other.mjs").seen));
        console.log(String(require("./root.mjs").seen), String(thread.join()));`,
      "root.mjs": `import "package/lib.mjs"; ${importer}`,
      "other.mjs": importer,
      "sibling.cjs": untaken,
      "file.cjs": `
        const { signal, until, letOthersBlock } = require("./helpers.cjs");
        signal("runs"); until("asks"); letOthersBlock();
        require("package/lib.mjs");
        ${requirer === "file" ? untaken : ""}
        exports.late = 2;`,
      "node_modules/package/lib.mjs": `export const value = 1;`,
    });
    const outfile = join(String(own), isWindows ? "program.exe" : "program");
    const flags = ["--aot-allow-code-from-disk", "--external", "package/*", "--outfile", outfile];
    expect(await run(bunExe(), "compile", join(String(own), "main.cjs"), ...flags)).toMatchObject({ exitCode: 0 });
    await using proc = Bun.spawn({ cmd: [outfile], cwd: String(own), env: bunEnv, stderr: "pipe" });
    expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual(["2 2\n", "", 0]);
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
    const flags = ["--aot-allow-code-from-disk", "--external", "package/*", "--outfile", outfile];
    expect(await run(bunExe(), "compile", join(String(own), "main.mjs"), ...flags)).toMatchObject({ exitCode: 0 });
    await using proc = Bun.spawn({ cmd: [outfile], cwd: String(own), env: bunEnv, stderr: "pipe" });
    expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual(["1\n1\n", "", 0]);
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

describe.concurrent("when a top-level await ends on a Thread", () => {
  const common = {
    "log.mjs": `
      const main = Thread.current;
      export const log = name => console.log(name + (Thread.current === main ? "" : " on a Thread"));
      export const gates = [Promise.withResolvers(), Promise.withResolvers()];
      export const onThread = fn => setImmediate(() => new Thread(fn));`,
    "first.mjs": `await gates[0].promise;`,
    "second.mjs": `await gates[1].promise;`,
    "a.mjs": `import "./first.mjs"; log("a"); signal("a");`,
    "b.mjs": `import "./first.mjs"; log("b"); signal("b");`,
    "c.mjs": `import "./second.mjs"; log("c");`,
    "above-a.mjs": `import "./a.mjs"; log("above a");`,
    "joins.mjs": `new Thread(() => (gates[0].resolve(), new Promise(setImmediate))).join(); log("joined");`,
  };
  const importAndOpen = (name: string) => `onThread(() => (setImmediate(gates[0].resolve), import("./${name}.mjs")));`;
  const whileJoined = (body: string) => `
    const open = index => (gates[index].resolve(), new Promise(setImmediate));
    setImmediate(() => new Thread(async () => { ${body} }).join());`;

  /** The entry point imports start.mjs and the given modules, and logs "entry". */
  const cases: [name: string, imports: string[], files: Record<string, string>, lines: string[], error?: string][] = [
    [
      "that began it, the entry point and its imports run on the main thread",
      ["importer"],
      {
        "start.mjs": `new Thread(() => import("./begun.mjs")); until("begun"); setImmediate(() => ran("idle"));`,
        "begun.mjs": `signal("begun"); do await Bun.sleep(1); while (!Object.hasOwn(runs, "idle")); log("begun");`,
        "importer.mjs": `import "./begun.mjs"; log("importer");`,
      },
      ["begun on a Thread", "importer", "entry"],
    ],
    [
      "that resolves its promise, they run on the main thread, in order",
      ["a", "b", "above-a"],
      { "start.mjs": `onThread(() => gates[0].resolve());` },
      ["a", "b", "above a", "entry"],
    ],
    [
      "while the main thread is in another import, they run before the later imports",
      ["a", "joins", "b"],
      {},
      ["joined", "a", "b", "entry"],
    ],
    [
      "while the main thread is in another import, one that a later import needs keeps its place",
      ["b", "a", "joins", "above-a"],
      {},
      ["joined", "b", "a", "above a", "entry"],
    ],
    [
      "and then another on the main thread, they keep their order",
      ["a", "both"],
      {
        "start.mjs": `setImmediate(() => (require("./joins.mjs"), gates[1].resolve()));`,
        "both.mjs": `import "./first.mjs"; import "./second.mjs"; log("both");`,
      },
      ["joined", "a", "both", "entry"],
    ],
    [
      "while the main thread is in another import, the later imports that do not wait for it come first",
      ["a", "joins", "above-b", "plain", "last"],
      {
        "above-b.mjs": `import "./b.mjs"; log("above b");`,
        "plain.mjs": `import "./main.mjs"; log("plain");`,
        "last.mjs": `import "./first.mjs"; log("last");`,
      },
      ["joined", "plain", "a", "b", "above b", "last", "entry"],
    ],
    [
      "a require() of one of them by the main thread runs only that one",
      ["a", "b"],
      { "start.mjs": `setImmediate(() => (require("./joins.mjs"), require("./b.mjs"), log("required")));` },
      ["joined", "b", "required", "a", "entry"],
    ],
    [
      "they do not run inside a require() of something else",
      ["a"],
      {
        "start.mjs": `
          setImmediate(() => {
            new Thread(() => (gates[0].resolve(), new Promise(setImmediate))).join();
            try { require("./brief.mjs"); } catch {}
            log("required");
          });`,
        "brief.mjs": `if (runs.never) await 0;`,
      },
      ["required", "a", "entry"],
    ],
    [
      "right after another, they keep their order",
      ["a", "c", "both"],
      {
        "start.mjs": whileJoined(`await open(0); await open(1);`),
        "both.mjs": `import "./a.mjs"; import "./second.mjs"; log("both");`,
      },
      ["a", "c", "both", "entry"],
    ],
    [
      "right after another, the jobs of that one's importers come first",
      ["a", "awaits"],
      {
        "start.mjs": whileJoined(`await open(1); await open(0);`),
        "awaits.mjs": `import "./c.mjs"; await 0; log("awaits");`,
      },
      ["c", "awaits", "a", "entry"],
    ],
    [
      "that imports one of them just afterwards, the main thread's event loop goes on while that runs",
      ["shared", "a"],
      {
        "start.mjs": `
          setImmediate(() => {
            new Thread(() => (gates[0].resolve(), new Promise(setImmediate).then(() => import("./shared.mjs"))));
            until("shared");
            setImmediate(() => setImmediate(() => ran("loop")));
          });`,
        "shared.mjs": `
          import "./first.mjs";
          signal("shared");
          while (!Object.hasOwn(runs, "loop")) Bun.sleepSync(1);
          log("shared");
          await 0;`,
      },
      ["shared on a Thread", "a", "entry"],
    ],
    [
      "that is held up in one of them, the importers of a later await do not wait for it",
      ["a", "shared", "both"],
      {
        "start.mjs": `${importAndOpen("shared")} setImmediate(() => (until("shared"), gates[1].resolve()));`,
        "shared.mjs": `import "./first.mjs"; signal("shared"); until("both"); log("shared");`,
        "both.mjs": `import "./a.mjs"; import "./second.mjs"; log("both"); signal("both");`,
      },
      ["a", "both", "shared on a Thread", "entry"],
    ],
    [
      "that the main thread has joined, it can require() one of them",
      ["above-a", "b"],
      { "start.mjs": whileJoined(`await open(0); require("./above-a.mjs");`) },
      ["a on a Thread", "above a on a Thread", "b", "entry"],
    ],
    [
      "that the main thread has joined, it can use a deferred module that imports them",
      ["a", "b"],
      {
        "start.mjs": whileJoined(`setImmediate(open, 0); await import("./own.mjs");`),
        "own.mjs": `import defer * as deferred from "./deferred.mjs"; log(deferred.name);`,
        "deferred.mjs": `import "./a.mjs"; import "./b.mjs"; export const name = "deferred";`,
      },
      ["a on a Thread", "b on a Thread", "deferred on a Thread", "entry"],
    ],
    [
      "that imports one of them, the earlier ones run beside it and the later ones after it",
      ["a", "shared", "b", "above-a"],
      {
        "start.mjs": importAndOpen("shared"),
        "shared.mjs": `import "./first.mjs"; until("a"); letOthersBlock(); log("shared");`,
      },
      ["a", "shared on a Thread", "b", "above a", "entry"],
    ],
    [
      "that goes on with a module of its own, the main thread does not wait for that",
      ["a"],
      {
        "start.mjs": importAndOpen("own"),
        "own.mjs": `import "./first.mjs"; until("after entry"); log("own");`,
      },
      ["a", "entry", "own on a Thread"],
    ],
    [
      "that the main thread has joined, it runs what it has imported",
      ["above-a", "b"],
      {
        "start.mjs": whileJoined(`setImmediate(open, 0); await import("./above-a.mjs");`),
      },
      ["a on a Thread", "above a on a Thread", "b", "entry"],
    ],
    [
      "that the main thread has joined, it runs what it imports afterwards",
      ["defers"],
      {
        "start.mjs": whileJoined(`await open(0); await import("./defers.mjs");`),
        "defers.mjs": `import defer * as deferred from "./deferred.mjs"; export { deferred }; log("defers");`,
        "deferred.mjs": `import "./awaits.mjs"; log("deferred");`,
        "awaits.mjs": `import "./a.mjs"; import "./b.mjs"; import "./above-a.mjs"; await 0; log("awaits");`,
      },
      ["a on a Thread", "b on a Thread", "above a on a Thread", "awaits on a Thread", "defers on a Thread", "entry"],
    ],
    [
      "that has imported the entry point as a cycle, the entry point runs on the main thread",
      ["a"],
      {
        "start.mjs": `
          new Thread(() => (until("idle"), import("./main.mjs").then(() => gates[0].resolve())));
          setImmediate(() => signal("idle"));`,
      },
      ["a", "entry"],
    ],
    [
      "that waits for the entry point, that and its imports run on the main thread",
      ["a"],
      {
        "start.mjs": `onThread(() => (setImmediate(gates[0].resolve), import("./main.mjs").then(() => log("imported"))));`,
      },
      ["a", "entry", "imported on a Thread"],
    ],
    [
      "that then requires the entry point, it is refused",
      ["a"],
      {
        "start.mjs": whileJoined(`await open(0); try { require("./main.mjs"); } catch (error) { log(error.name); }`),
      },
      ["TypeError on a Thread", "a", "entry"],
    ],
    [
      "the modules of an import() by the main thread run there",
      [],
      {
        "start.mjs": `await import("./importer.mjs");`,
        "opens.mjs": `onThread(() => gates[0].resolve());`,
        "importer.mjs": `import "./opens.mjs"; import "./a.mjs"; log("importer");`,
      },
      ["a", "importer", "entry"],
    ],
    [
      "that stays alive, the main thread reports an importer's error",
      ["throws"],
      {
        "start.mjs": `
          onThread(() => (setInterval(() => {}, 1e6), gates[0].resolve()));
          process.on("exit", () => log("exit"));`,
        "throws.mjs": `import "./first.mjs"; log("throws"); throw new Error("thrown");`,
      },
      ["throws", "exit"],
      "error: thrown",
    ],
    [
      "that then rejects another, the main thread runs them before it reports that",
      ["a", "c"],
      {
        "start.mjs": `
          ${whileJoined(`await open(0); gates[1].reject(new Error("rejected")); await new Promise(setImmediate);`)}
          process.on("exit", () => log("exit"));`,
      },
      ["a", "exit"],
      "error: rejected",
    ],
  ];

  describe.each(["from source", "compiled"])("%s", mode => {
    for (const [name, imports, own, lines, error] of cases) {
      test(
        name,
        async () => {
          const files = {
            ...common,
            "main.mjs": `
            ${["start", ...imports].map(name => `import "./${name}.mjs";`).join(" ")}
            log("entry");
            setImmediate(() => signal("after entry"));`,
            "start.mjs": "",
            ...own,
          };
          const head = `
          import { runs, ran, signal, until, letOthersBlock } from "./helpers.cjs";
          import { log, gates, onThread } from "./log.mjs";`;
          using dir = tempDir("threads-importers", {
            ...Object.fromEntries(Object.entries(files).map(([name, text]) => [name, head + text])),
            "helpers.cjs": helpers,
            "log.mjs": common["log.mjs"],
          });
          const main = join(String(dir), "main.mjs");
          const program = join(String(dir), isWindows ? "program.exe" : "program");
          if (mode === "compiled") {
            const flags = ["--aot-testing=CheckSharingAtRunTime", "--outfile", program];
            expect(await run(bunExe(), "compile", main, ...flags)).toMatchObject({ exitCode: 0 });
          }
          expect(await (mode === "compiled" ? run(program) : run(bunExe(), "--useJSThreads", main))).toEqual({
            stdout: lines.join("\n"),
            stderr: error ? expect.stringContaining(error) : "",
            exitCode: error ? 1 : 0,
          });
        },
        mode === "compiled" ? 120_000 : undefined,
      );
    }
  });
});

describe.concurrent("before the entry point has begun", () => {
  const head = `const { signal, until, letOthersBlock, log } = require("./helpers.cjs");`;
  const common = {
    "helpers.cjs": `${helpers}
      const main = Thread.current;
      exports.log = text => console.log(String(text).split(/[:"]/)[0].trim() + (Thread.current === main ? "" : " on a Thread"));`,
    "main.mjs": `import "./start.cjs"; import "./later.cjs"; ${head} log("entry"); export const value = String("value");`,
    "later.cjs": `${head} log("later");`,
    "above.mjs": `export { value } from "./main.mjs";`,
  };
  const start = (load: string, then = `until("asks"); letOthersBlock();`) => `${head}
    const thread = (exports.thread = new Thread(async () => {
      signal("asks");
      try { log(${load}); } catch (error) { log(error.message); }
    }));
    ${then}`;
  const imports = (name: string) => `(await import("./${name}")).value`;
  const refusal = "require() async module on a Thread";

  const cases: [name: string, files: Record<string, string>, lines: string[]][] = [
    ["an import() of it waits", { "start.cjs": start(imports("main.mjs")) }, ["later", "entry", "value on a Thread"]],
    [
      "an import() of its importer waits",
      { "start.cjs": start(imports("above.mjs")) },
      ["later", "entry", "value on a Thread"],
    ],
    [
      "a require() of it throws",
      { "start.cjs": start(`require("./main.mjs")`, "thread.join();") },
      [refusal, "later", "entry"],
    ],
    [
      "a require() of its importer throws",
      { "start.cjs": start(`require("./above.mjs")`, "thread.join();") },
      [refusal, "later", "entry"],
    ],
    [
      "an import() of it is rejected if a dependency joins the thread",
      { "start.cjs": start(imports("main.mjs"), "thread.join();") },
      ["Deadlock on a Thread", "later", "entry"],
    ],
    [
      "an import() of it settles when it joins the thread, while another has a timer",
      {
        "start.cjs": start(imports("main.mjs")),
        "main.mjs": `
          import { thread } from "./start.cjs"; ${head}
          export const value = String("value");
          new Thread(() => void setInterval(() => {}, 1));
          thread.join();
          log("entry");
          process.exit();`,
      },
      ["value on a Thread", "entry"],
    ],
    [
      "an import() of it is rejected if its load fails",
      {
        "start.cjs": start(imports("main.mjs")),
        "later.cjs": `exports.ran = true; process.on("uncaughtException", () => {}); throw new Error("thrown");`,
      },
      ["Cannot import the entry point on a Thread"],
    ],
  ];

  test.each(cases)("from source, %s", async (_, files, lines) => {
    using dir = tempDir("threads-entry-point", { ...common, ...files });
    const result = await run(bunExe(), "--useJSThreads", join(String(dir), "main.mjs"));
    expect(result).toEqual({ stdout: lines.join("\n"), stderr: "", exitCode: 0 });
  });

  test.each(cases)(
    "compiled, %s",
    async (_, files, lines) => {
      using dir = tempDir("threads-entry-point", { ...common, ...files });
      const program = join(String(dir), isWindows ? "program.exe" : "program");
      const flags = ["--aot-testing=CheckSharingAtRunTime", "--outfile", program];
      expect(await run(bunExe(), "compile", join(String(dir), "main.mjs"), ...flags)).toMatchObject({ exitCode: 0 });
      expect(await run(program)).toEqual({ stdout: lines.join("\n"), stderr: "", exitCode: 0 });
    },
    120_000,
  );

  test("an import() of it as text does not wait", async () => {
    const load = `typeof (await import("./main.mjs", { with: { type: "text" } })).default`;
    using dir = tempDir("threads-entry-point", { ...common, "start.cjs": start(load, "thread.join();") });
    const result = await run(bunExe(), "--useJSThreads", join(String(dir), "main.mjs"));
    expect(result).toEqual({ stdout: "string on a Thread\nlater\nentry", stderr: "", exitCode: 0 });
  });

  test("an import() of it waits if it was started by another name", async () => {
    using dir = tempDir("threads-entry-point", { ...common, "start.cjs": start(imports("main.mjs")) });
    const cmd = [bunExe(), "--useJSThreads", "./main"];
    await using proc = Bun.spawn({ cmd, argv0: "node", cwd: String(dir), env: bunEnv, stderr: "pipe" });
    const result = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(result).toEqual(["later\nentry\nvalue on a Thread\n", "", 0]);
  });

  test.each([
    ["import()", start(imports("main.cjs")), ["entry", "value on a Thread"]],
    ["require()", start(`require("./main.cjs")`, "thread.join();"), [refusal, "entry"]],
  ])("%s on the thread of a preload does not run a CommonJS one", async (_, preload, lines) => {
    using dir = tempDir("threads-entry-point", {
      ...common,
      "preload.cjs": preload,
      "main.cjs": `${head} log("entry"); exports.value = "value"; new Thread(() => require("./main.cjs")).join();`,
    });
    const result = await run(bunExe(), "--useJSThreads", `--cwd=${dir}`, "--preload=./preload.cjs", "main.cjs");
    expect(result).toEqual({ stdout: lines.join("\n"), stderr: "", exitCode: 0 });
  });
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
