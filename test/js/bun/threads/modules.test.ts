import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir, withoutAsanQuarantine } from "harness";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const helpers = /* js */ `
  // How often each module has been evaluated.
  globalThis.runs = {};
  const lock = new Lock();
  globalThis.ran = name => lock.hold(() => { runs[name] = (runs[name] ?? 0) + 1; });
  globalThis.print = value => console.log(JSON.stringify(value));

  const counters = {};
  const counter = name => lock.hold(() => (counters[name] ??= { count: 0 }));
  globalThis.signal = name => {
    Atomics.add(counter(name), "count", 1);
    Atomics.notify(counter(name), "count");
  };
  globalThis.until = (name, count = 1) => {
    const it = counter(name);
    for (let seen; (seen = Atomics.load(it, "count")) < count; ) Atomics.wait(it, "count", seen);
  };

  // Four threads. A module that calls until("all", 4) is still being evaluated when the last one asks for it.
  globalThis.start = fn => Array.from({ length: 4 }, (_, i) => new Thread(() => (signal("all"), fn(i))));
  globalThis.inParallel = fn => start(fn).map(thread => thread.join());
  globalThis.onThread = fn => new Thread(fn).join();
  globalThis.caught = fn => { try { fn(); } catch (error) { return error; } };
`;

const spawn = (cwd: string, ...cmd: string[]) => spawnWith({}, cwd, ...cmd);

async function spawnWith(options: Record<string, string>, cwd: string, ...cmd: string[]) {
  // With Malloc, LeakSanitizer reports atoms of the VM of `bun build`.
  const env = { ...bunEnv, BUN_JSC_useJSThreads: "1", ...options, ...(cmd[1] === "build" && { Malloc: undefined }) };
  await using proc = Bun.spawn({ cmd, cwd, env, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

/** Runs the first file, which prints `expected`. */
function prints(name: string, files: Record<string, string>, expected: unknown, flags: string[] = []) {
  test.concurrent(name, async () => {
    using dir = tempDir("threads-modules", { ...files, "helpers.mjs": helpers, "node_modules/.keep": "" });
    expect(await spawn(String(dir), bunExe(), "--preload=./helpers.mjs", ...flags, Object.keys(files)[0])).toEqual({
      stdout: JSON.stringify(expected),
      stderr: "",
      exitCode: 0,
    });
  });
}

const four = <T>(value: T) => [value, value, value, value];

prints(
  "a module whose require() was refused runs when its caller has ended",
  {
    "main.mjs": `
      globalThis.log = [];
      await import("./caller.mjs");
      log.push("imports");
      await new Thread(() => import("./refused.mjs")).asyncJoin();
      print(log);`,
    "awaits.mjs": `await 0;`,
    "caller.mjs": `import "./awaits.mjs"; log.push(caught(() => require("./refused.mjs")).code);`,
    "refused.mjs": `import "./caller.mjs"; log.push("runs");`,
  },
  ["ERR_REQUIRE_ASYNC_MODULE", "runs", "imports"],
);

describe("a module is evaluated once", () => {
  const bodies = {
    "lib.cjs": `ran("lib"); until("all", 4); exports.value = require("./dep.ts").make();`,
    "lib.mjs": `import { make } from "./dep.ts"; ran("lib"); until("all", 4); export const value = make();`,
  };
  const loads = {
    "require()": (path: string) => `require("${path}")`,
    "import()": (path: string) => `import("${path}")`,
    "both": (path: string) => `(i & 1 ? require("${path}") : import("${path}"))`,
  };
  for (const entry of ["main.cjs", "main.mjs"])
    for (const [lib, body] of Object.entries(bodies))
      for (const [how, load] of Object.entries(loads))
        prints(
          `${how} of ${lib} while ${entry} is in join()`,
          {
            [entry]: `
              const load = async i => (await ${load("./" + lib)}).value;
              Promise.all([...inParallel(load), load(0), load(1)]).then(values => print([[...new Set(values)], runs.lib, runs.dep]));`,
            [lib]: body,
            "dep.ts": `(globalThis as any).ran("dep"); export function make(): object { return { made: true }; }`,
          },
          [[{ made: true }], 1, 1],
        );

  prints(
    "built-in modules",
    {
      "main.mjs": `
        const names = ["node:http", "node:stream", "node:zlib", "node:buffer", "node:constants", "node:util/types", "node:module", "bun:sqlite"];
        const loaded = await Promise.all(inParallel(async i => {
          until("all", 4);
          const modules = [];
          for (const name of names) modules.push(i & 1 || name === "bun:sqlite" ? require(name) : (await import(name)).default);
          return modules;
        }));
        print(names.filter((name, index) => loaded.some(modules => modules[index] !== require(name))));`,
    },
    [],
  );

  prints(
    "data files",
    {
      "main.mjs": `
        const loads = [() => require("./a.json"), () => require("./b.toml"), () => import("./c.json", { with: { type: "json" } }), () => import("./d.txt")];
        const loaded = await Promise.all(inParallel(() => (until("all", 4), Promise.all(loads.map(load => load())))));
        const own = await Promise.all(loads.map(load => load()));
        print([loaded.map(values => values.every((value, i) => value === own[i])), own[0], own[1], own[2].default, own[3].default]);`,
      "a.json": `{"a":1}`,
      "b.toml": `b = 2`,
      "c.json": `{"c":3}`,
      "d.txt": `four`,
    },
    [four(true), { a: 1 }, { b: 2 }, { c: 3 }, "four"],
  );

  prints(
    "while an import() of the main thread is held up by its join()",
    {
      "main.mjs": `
        const same = [];
        for (let turns = 0; turns < 6; turns++) {
          const pending = import("./a" + turns + ".mjs");
          for (let i = 0; i < turns; i++) await new Promise(setImmediate);
          const theirs = onThread(() => import("./a" + turns + ".mjs"));
          same.push((await theirs) === (await pending));
        }
        print([same, runs]);`,
      ...Object.fromEntries(
        [0, 1, 2, 3, 4, 5].flatMap(i => [
          [`a${i}.mjs`, `import "./b${i}.mjs"; ran("a");`],
          [`b${i}.mjs`, `import "./c${i}.cjs"; ran("b");`],
          [`c${i}.cjs`, `ran("c"); exports.c = 1;`],
        ]),
      ),
    },
    [[true, true, true, true, true, true], { c: 6, b: 6, a: 6 }],
  );

  for (const [when, first] of [
    ["", ``],
    [" after a top-level await", `await 0;`],
  ])
    prints(
      `a later static import of the entry point is evaluated by the thread that needs it${when}`,
      {
        "main.mjs": `
          import { seen } from "./starter.mjs";
          import { id } from "./later.mjs";
          print([(await seen), id, Thread.current.id, runs]);`,
        "first.mjs": `${first} export {};`,
        "starter.mjs": `import "./first.mjs"; export const seen = onThread(async () => (await import("./later.mjs")).id);`,
        "later.mjs": `import "./first.mjs"; ran("later"); export const id = Thread.current.id;`,
      },
      [1, 1, 0, { later: 1 }],
    );
});

describe("a thread sees the modules that started it as a cyclic import does", () => {
  const worker = {
    "worker.mjs": `import { early } from "./main.mjs"; export const value = early + 1;`,
    "load.mjs": `export const load = async () => (await import("./worker.mjs")).value;`,
    "slow.mjs": `await 0;`,
  };
  const head = `import { load } from "./load.mjs"; export const early = 1;`;
  for (const [name, main] of Object.entries({
    "join()": `onThread(load).then(print);`,
    "require()": `print(onThread(() => require("./worker.mjs").value));`,
    "a thread of a thread": `onThread(() => onThread(load)).then(print);`,
    "a wait that is not a join()": `new Thread(async () => { print(await load()); signal("done"); }); until("done");`,
    "asyncJoin()": `print(await new Thread(load).asyncJoin());`,
    "after a top-level await": `await 0; print(await onThread(load));`,
    "after the top-level await of an import": `import "./slow.mjs"; onThread(load).then(print);`,
    "in an awaited function": `async function main() { await 0; print(await onThread(load)); } await main();`,
    "by an awaited function that has returned": `
      async function spawn() { await 0; return new Thread(async () => { until("go"); print(await load()); }); }
      const thread = await spawn();
      signal("go");
      await thread.asyncJoin();`,
  }))
    prints(name, { "main.mjs": head + main, ...worker }, 2);

  prints(
    "started by an import after its top-level await",
    {
      "main.mjs": `import { thread } from "./starter.mjs"; export const early = 1; signal("go"); until("done"); thread.join().then(print);`,
      "starter.mjs": `
        import { load } from "./load.mjs";
        await 0;
        export const thread = new Thread(() => (until("go"), load().finally(() => signal("done"))));`,
      ...worker,
    },
    2,
  );

  prints(
    "CommonJS",
    {
      "main.cjs": `
        exports.early = 1;
        const keys = inParallel(async i => Object.keys(i & 1 ? require("./main.cjs") : (await import("./main.cjs")).default));
        exports.late = 2;
        Promise.all(keys).then(async keys => print([keys, (await import("./main.cjs")).late]));`,
    },
    [four(["early"]), 2],
  );

  prints(
    "but it waits for the top-level await of their importers",
    {
      "main.mjs": `
        import { load } from "./load.mjs";
        export const early = 1;
        print(await Promise.all(start(load).map(thread => thread.asyncJoin())));`,
      ...worker,
      "worker.mjs": `import { early } from "./main.mjs"; until("all", 4); await new Promise(setImmediate); export const value = early + 1;`,
    },
    four(2),
  );
});

describe("cycles", () => {
  prints(
    "two threads enter a CommonJS cycle from both ends",
    {
      "main.cjs": `
        const threads = ["a", "b"].map(name => new Thread(() => require("./" + name + ".cjs").other()));
        print([threads.map(thread => thread.join()), runs.a, runs.b]);`,
      ...Object.fromEntries(
        ["ab", "ba"].map(([own, other]) => [
          `${own}.cjs`,
          `ran("${own}"); signal("in"); until("in", 2);
           const other = require("./${other}.cjs");
           exports.name = "${own}"; exports.other = () => other.name;`,
        ]),
      ),
    },
    [["b", "a"], 1, 1],
  );

  prints(
    "threads enter a cycle of static imports from both ends",
    {
      "main.mjs": `print([await Promise.all(inParallel(async i => (await import(i & 1 ? "./b.mjs" : "./a.mjs")).other())), runs.a, runs.b]);`,
      ...Object.fromEntries(
        ["ab", "ba"].map(([own, other]) => [
          `${own}.mjs`,
          `import { name as it } from "./${other}.mjs"; ran("${own}"); until("all", 4); export const name = "${own}", other = () => it;`,
        ]),
      ),
    },
    [["b", "a", "b", "a"], 1, 1],
  );

  for (const [lib, body] of Object.entries({
    "lib.cjs": `exports.early = 1; signal("in"); exports.seen = thread.join();`,
    "lib.mjs": `export const early = 1; signal("in"); export const seen = thread.join();`,
  }))
    prints(
      `${lib} joins an older thread that is waiting for it`,
      {
        "main.mjs": `
          globalThis.thread = new Thread(() => (until("in"), require("./${lib}").early));
          print((await import("./${lib}")).seen);`,
        [lib]: body,
      },
      1,
    );
});

describe("top-level await", () => {
  prints(
    "import() waits for it, and goes on on its own thread",
    {
      "main.mjs": `
        async function load() {
          const thread = Thread.current;
          return (await import("./slow.mjs")).value + ":" + (thread === Thread.current);
        }
        const threads = start(load);
        until("in");
        print([await load(), await Promise.all(threads.map(thread => thread.join())), runs]);`,
      "slow.mjs": `ran("slow"); signal("in"); until("all", 4); await Bun.sleep(1); export const value = 1;`,
    },
    ["1:true", four("1:true"), { slow: 1 }],
  );

  for (const [outcome, end, expected] of [
    ["ends", ``, ["fulfilled", "fulfilled", { importer: 1 }]],
    ["throws", `throw "boom";`, ["boom", "boom", {}]],
  ] as const)
    prints(
      `it ${outcome} on a thread that is joined in the middle of evaluating an importer`,
      {
        "main.mjs": `
          const outcome = path => import(path).then(() => "fulfilled", error => error);
          globalThis.gate = { open: 0 };
          globalThis.thread = new Thread(outcome, "./slow.mjs");
          until("in");
          print([await outcome("./importer.mjs"), await thread.join(), runs]);`,
        "slow.mjs": `signal("in"); await Atomics.waitAsync(gate, "open", 0).value; ${end}`,
        "importer.mjs": `import "./slow.mjs"; import "./joiner.mjs"; ran("importer");`,
        "joiner.mjs": `Atomics.store(gate, "open", 1); Atomics.notify(gate, "open"); thread.join(); export {};`,
      },
      expected,
    );

  prints(
    "require() refuses it",
    {
      "main.mjs": `print([onThread(() => caught(() => require("./slow.mjs"))).message.includes("async module"), (await import("./slow.mjs")).value, runs]);`,
      "slow.mjs": `ran("slow"); await Bun.sleep(1); export const value = 1;`,
    },
    [true, 1, { slow: 1 }],
  );
});

describe("deadlocks", () => {
  prints(
    "a module joins an older thread that already awaits it",
    {
      "main.mjs": `
        const thread = new Thread(async () => {
          until("begun");
          setImmediate(signal, "importing");
          return (await import("./lib.mjs")).early;
        });
        globalThis.older = thread;
        print((await import("./lib.mjs")).joined);`,
      "lib.mjs": `
        export const early = 1;
        await new Promise(resolve => setImmediate(() => resolve((signal("begun"), until("importing")))));
        export const joined = await older.join();`,
    },
    1,
  );

  prints(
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
        print(thread.join());`,
      "lib.cjs": `exports.early = 1; signal("begun"); until("loaded"); exports.late = 2;`,
    },
    ["early"],
  );

  prints(
    "an import is rejected if its top-level await needs the thread that is joining",
    {
      "main.mjs": `
        const begun = (globalThis.begun = Promise.withResolvers());
        const pending = import("./lib.mjs");
        await begun.promise;
        const load = () => import("./above.mjs").then(module => module.seen, error => error.message.split(":")[0]);
        const early = [new Thread(load), new Thread(load)].map(thread => thread.join());
        await pending;
        print(await Promise.all([...early, new Thread(load).asyncJoin()]));`,
      "above.mjs": `import { value } from "./lib.mjs"; export const seen = value;`,
      "lib.mjs": `begun.resolve(); await new Promise(setImmediate); export const value = 1;`,
    },
    ["Deadlock", "Deadlock", 1],
  );

  prints(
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
        print(await thread.join());`,
      "lib.mjs": `begun.resolve(); for (const step of steps) await step.promise; export const value = 1;`,
    },
    1,
  );
});

describe("failures", () => {
  prints(
    "every thread gets the error of an ES module",
    {
      "main.mjs": `
        const load = i => (i & 1 ? caught(() => require("./bad.mjs")) : import("./bad.mjs").catch(error => error));
        const errors = await Promise.all([...inParallel(load), load(0), load(1)]);
        print([[...new Set(errors)].map(String), runs]);`,
      "bad.mjs": `ran("bad"); until("all", 4); throw new Error("boom"); export {};`,
    },
    [["Error: boom"], { bad: 1 }],
  );

  prints(
    "the next thread tries a CommonJS module again",
    {
      "main.cjs": `print([inParallel(() => { try { return require("./flaky.cjs").value; } catch (error) { return error; } }).sort(), runs]);`,
      "flaky.cjs": `ran("flaky"); until("all", 4); if (runs.flaky === 1) throw "boom"; exports.value = "ok";`,
    },
    [["boom", "ok", "ok", "ok"], { flaky: 2 }],
  );

  prints(
    "errors of resolving, transpiling and linking",
    {
      "main.mjs": `
        const paths = ["./missing.mjs", "./imports-missing.mjs", "./syntax.mjs", "./link.mjs"];
        const load = i => Promise.all(paths.map(path => (i & 1 ? caught(() => require(path)) : import(path).catch(error => error))));
        const errors = await Promise.all([...inParallel(load), load(0)]);
        print([...new Set(errors.map(list => list.map(error => error.name).join()))]);`,
      "imports-missing.mjs": `import "./missing.mjs";`,
      "syntax.mjs": `export const a = 1 +;`,
      "link.mjs": `import { nothing } from "./empty.mjs"; nothing();`,
      "empty.mjs": `export {};`,
    },
    ["ResolveMessage,ResolveMessage,BuildMessage,SyntaxError"],
  );

  prints(
    "a stack trace is source mapped on every thread",
    {
      "main.mjs": `print(caught(onThread(() => require("./throws.ts").fail)).stack.match(/throws\\.ts:\\d+/)[0]);`,
      "throws.ts": `type A = 1;\n\ninterface B {\n}\nexport function fail() {\n  throw new Error();\n}`,
    },
    "throws.ts:6",
  );
});

test.concurrent("a thread prints the source of a bundled module that another evicts", async () => {
  // Long enough that the threads are nearly always reading the source map.
  const bundle = (line: number) => {
    const source =
      Buffer.alloc((line - 1) * 64, "//" + Buffer.alloc(61, "x") + "\n") +
      "export function fail() { throw new Error(); }\n";
    // That the second line of the output is this one: AA, its number counted from 0, and A.
    const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let number = "";
    for (let rest = (line - 1) << 1; rest; rest >>>= 5) number += digits[(rest & 31) | (rest >>> 5 ? 32 : 0)];
    const map = { version: 3, sources: ["in.ts"], sourcesContent: [source], names: [], mappings: `;AA${number}A` };
    return `// @bun
export function fail() { throw new Error(); }
loads++;
//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString("base64")}
`;
  };
  using dir = tempDir("threads-evicted-source-map", {
    "bundled.js": bundle(8001),
    "changed.js": bundle(8002),
    "main.mjs": `
      import { copyFileSync } from "node:fs";
      import { join } from "node:path";
      globalThis.loads = 0;
      const path = join(import.meta.dirname, "bundled.js");
      const load = () => {
        delete require.cache[path];
        return import(path);
      };
      const printedLine = fail => {
        try {
          fail();
        } catch (error) {
          return Number(/^(\\d+) \\| export function fail/m.exec(Bun.inspect(error))?.[1]);
        }
      };
      const { fail } = await load();
      const state = { isDone: false };
      const threads = Array.from({ length: 4 }, () => new Thread(() => {
        let wrong = 0;
        while (!Atomics.load(state, "isDone")) {
          if (![8001, 8002].includes(printedLine(fail))) wrong++;
        }
        return wrong;
      }));
      // The code cache keeps one module of each text, so only if the text stays the same is the one before destroyed.
      for (let i = 0; i < 30; i++) {
        await load();
        Bun.gc(true);
      }
      copyFileSync(join(import.meta.dirname, "changed.js"), path);
      const changed = await load();
      Atomics.store(state, "isDone", true);
      const wrong = threads.map(thread => thread.join());
      console.log(JSON.stringify({ loads, wrong, line: printedLine(changed.fail) }));

      // A collection waits for the threads that read. So a text is only freed under them if no other has taken its place before.
      Atomics.store(state, "isDone", false);
      const readers = Array.from({ length: 4 }, () => new Thread(() => {
        while (!Atomics.load(state, "isDone")) printedLine(fail);
      }));
      for (let i = 0; i < 30; i++) {
        await load().then(() => {});
        delete require.cache[path];
        await new Promise(setImmediate);
        Bun.gc(true);
      }
      Atomics.store(state, "isDone", true);
      for (const reader of readers) reader.join();
    `,
  });
  // So that nothing but the eviction frees code while an error is printed.
  expect(await spawnWith({ BUN_JSC_useDFGJIT: "0" }, String(dir), bunExe(), "main.mjs")).toEqual({
    stdout: JSON.stringify({ loads: 32, wrong: [0, 0, 0, 0], line: 8002 }),
    stderr: "",
    exitCode: 0,
  });
});

describe("threads load with the settings of the main thread", () => {
  prints(
    "transpiler and resolver options",
    {
      "main.mjs": `print(await onThread(async () => [...(await import("./lib.tsx")).default, (await import("./a.unknown")).default.endsWith("a.unknown")]));`,
      "tsconfig.json": JSON.stringify({
        compilerOptions: { jsx: "react", jsxFactory: "h", experimentalDecorators: true, paths: { "@/*": ["./*"] } },
      }),
      "lib.tsx": `
        import which from "pkg";
        import text from "@/a.note";
        import { macro } from "./macro.ts" with { type: "macro" };
        const h = (tag: string) => tag;
        let count;
        const decorate = (...args) => { count = args.length; };
        @decorate class A {}
        export default [<b />, count, DEFINED, which, text, macro()];`,
      "macro.ts": `export const macro = () => "expanded";`,
      "a.note": "note",
      "a.unknown": "not ) code",
      "node_modules/pkg/package.json": JSON.stringify({ exports: { custom: "./custom.js", default: "./none.js" } }),
      "node_modules/pkg/custom.js": `export default "custom";`,
    },
    ["b", 1, 7, "custom", "note", "expanded", true],
    ["--define=DEFINED=7", "--conditions=custom", "--loader=.note:text"],
  );

  prints(
    "require.extensions",
    {
      "main.cjs": `
        const handler = value => module => { module.exports = value; };
        require.extensions[".one"] = handler(1);
        const thread = new Thread(() => {
          const values = [require("./a")];
          require.extensions[".two"] = handler(2);
          signal("added");
          until("replaced");
          return [...values, require("./c")];
        });
        until("added");
        const two = require("./b");
        require.extensions[".one"] = handler(3);
        Bun.gc(true);
        signal("replaced");
        print([thread.join(), two]);`,
      "a.one": "",
      "b.two": "",
      "c.one": "",
    },
    [[1, 3], 2],
  );

  prints(
    "a handler of require.extensions is collected once it is replaced",
    {
      "main.cjs": `
        const handlers = [];
        function replace() {
          const handler = module => { module.exports = handlers.length; };
          handlers.push(new WeakRef((require.extensions[".one"] = handler)));
        }
        for (let i = 0; i < 20; i++) replace(), new Thread(replace).join();
        setImmediate(() => {
          Bun.gc(true);
          print([require("./a"), handlers.filter(it => it.deref()).length < 10]);
        });`,
      "a.one": "",
    },
    [40, true],
  );

  prints(
    "plugins",
    {
      "main.mjs": `
        const kinds = new Set();
        onThread(() => Bun.plugin({
          setup(build) {
            build.onResolve({ filter: /.*/, namespace: "made" }, ({ path, kind }) => (kinds.add(path + " " + kind), { path, namespace: "made" }));
            build.onLoad({ filter: /sync/, namespace: "made" }, () => ({ loader: "ts", contents: 'ran("sync"); export const value: number = 1;' }));
            build.onLoad({ filter: /late/, namespace: "made" }, () => new Promise(resolve => {
              new Thread(resolve, { loader: "js", contents: 'import { value as one } from "made:sync"; ran("late"); export const value = one + 1;' });
            }));
            build.module("virtual", () => ({ loader: "object", exports: { value: 3 } }));
          },
        }));
        async function load() {
          const thread = Thread.current;
          return [(await import("made:late")).value, require("virtual").value, thread === Thread.current];
        }
        const own = load();
        print([await Promise.all(inParallel(load)), await own, runs, [...kinds].sort()]);`,
    },
    [four([2, 3, true]), [2, 3, true], { sync: 1, late: 1 }, ["late dynamic-import", "sync import-statement"]],
  );

  test.concurrent("--hot watches what a thread has loaded", async () => {
    using dir = tempDir("threads-modules-hot", {
      "main.mjs": `console.log(new Thread(() => require("./lib.cjs")).join());`,
      "lib.cjs": `module.exports = "first";`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--useJSThreads", "--hot", "--no-clear-screen", "main.mjs"],
      cwd: String(dir),
      env: bunEnv,
    });
    let output = "";
    for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
      output += chunk;
      if (output.includes("second")) break;
      if (output === "first\n") writeFileSync(join(String(dir), "lib.cjs"), `module.exports = "second";`);
    }
    expect(output).toContain("second");
  });
});

prints(
  "require.cache and module objects can be changed while other threads load",
  {
    "main.cjs": `
      const Module = require("node:module");
      const resolveFilename = Module._resolveFilename;
      const paths = ["./a.cjs", "./b.mjs"].map(path => require.resolve(path));
      Promise.all(inParallel(async i => {
        let sum = 0;
        for (let round = 0; round < 40; round++) {
          const path = paths[(round >> 1) & 1];
          sum += (i === 3 ? await import(path) : require(path)).value;
          if (i === 0) delete require.cache[path];
          if (i === 1) for (const key in require.cache) require.cache[key]?.parent?.children.length;
          if (i === 2) Module._resolveFilename = round & 1 ? resolveFilename : (...args) => resolveFilename(...args);
        }
        return sum;
      })).then(print);`,
    "a.cjs": `module.parent = module.parent; exports.value = require("./b.mjs").value;`,
    "b.mjs": `export const value = 1;`,
  },
  four(40),
);

prints(
  "threads that use require.cache first at the same time get one object",
  {
    "main.cjs": `
      const gate = new Int32Array(new SharedArrayBuffer(4));
      const caches = inParallel(() => {
        Atomics.add(gate, 0, 1);
        while (Atomics.load(gate, 0) < 4);
        return require.cache;
      });
      print(new Set([...caches, require.cache]).size);`,
  },
  1,
);

prints(
  "a module that several threads require at once is one child",
  {
    "main.cjs": `
      const gate = new Int32Array(new SharedArrayBuffer(4));
      const { children } = module;
      const meet = count => {
        Atomics.add(gate, 0, 1);
        Atomics.notify(gate, 0);
        for (let seen; (seen = Atomics.load(gate, 0)) < 4 * count; ) Atomics.wait(gate, 0, seen);
      };
      const lengths = new Set();
      inParallel(i => {
        for (let round = 0; round < 200; round++) {
          // The longer the search, the more threads are between it and the push.
          if (!i) children.length = 20000, children.fill(module);
          meet(2 * round + 1);
          require("./child.cjs");
          meet(2 * round + 2);
          if (!i) lengths.add(children.length);
        }
      });
      print([...lengths]);`,
    "child.cjs": `exports.value = 1;`,
  },
  [20001],
);

for (const [where, load] of Object.entries({
  "the main thread": `storage.run(true, load)`,
  "a thread": `new Thread(() => storage.run(true, load)).asyncJoin()`,
  "a thread that has inherited it": `storage.run(true, () => new Thread(load).asyncJoin())`,
}))
  prints(
    `the modules of an import() do not see the AsyncLocalStorage store of ${where}`,
    {
      "main.mjs": `
        import { AsyncLocalStorage } from "node:async_hooks";
        const storage = new AsyncLocalStorage(), withStore = [];
        globalThis.look = name => void (storage.getStore() && withStore.push(name));
        Bun.plugin({ name: "plugin", setup(build) {
          for (const name of ["root", "inner"])
            build.onLoad({ filter: new RegExp(name + ".mjs$") }, async ({ path }) => {
              look("onLoad of " + name);
              return { contents: await Bun.file(path).text(), loader: "js" };
            });
        } });
        async function load() {
          await import("./imported.cjs");
          await import("./root.mjs");
          require("./required.mjs");
          look("importer");
        }
        await ${load};
        print(withStore);`,
      "imported.cjs": `look("imported");`,
      "root.mjs": `import "./inner.mjs"; import "./below-root.cjs"; look("root");`,
      "inner.mjs": `look("inner");`,
      "below-root.cjs": `look("below root");`,
      "required.mjs": `import "./below-required.cjs";`,
      "below-required.cjs": `look("below required");`,
    },
    ["onLoad of root", "below required", "importer"],
  );

prints(
  "Bun.ModuleGraph",
  {
    "main.mjs": `
      const graphs = [1, 2].map(id => new Bun.ModuleGraph({ globals: { id } }));
      const values = await Promise.all(inParallel(async i => (await graphs[i & 1].import("./app.mjs")).load()));
      const refused = onThread(() => [caught(() => new Bun.ModuleGraph()).name, caught(() => graphs[0].dispose()).name]);
      print([values, runs, refused]);`,
    "app.mjs": `ran("app"); export const load = () => onThread(async () => (await Bun.sleep(1), require("./lib.cjs")));`,
    "lib.cjs": `ran("lib"); module.exports = id;`,
  },
  [[1, 2, 1, 2], { app: 2, lib: 2 }, ["ConcurrentAccessError", "ConcurrentAccessError"]],
);

test("an imported CommonJS file keeps no more of its text than without threads", async () => {
  const megabytes = 32;
  using dir = tempDir("threads-modules-text", {
    "main.cjs": `
      const rss = () => (Bun.gc(true), process.memoryUsage.rss() / 2 ** 20);
      for (let i = 0; i < ${megabytes}; i++) require("./lib.cjs?" + i);
      const before = rss();
      for (let i = 0; i < ${megabytes}; i++) require("./imports" + i + ".mjs");
      console.log(rss() - before);`,
    "lib.cjs": `exports.text = () => "${Buffer.alloc(2 ** 20, "x")}";`,
    ...Object.fromEntries(Array.from({ length: megabytes }, (_, i) => [`imports${i}.mjs`, `import "./lib.cjs?${i}";`])),
  });
  // What the allocator holds back, as ASAN does, is in both.
  const [withThreads, without] = await Promise.all(
    ["1", "0"].map(async BUN_JSC_useJSThreads => {
      const env = { ...bunEnv, BUN_JSC_useJSThreads };
      await using proc = Bun.spawn({ cmd: [bunExe(), "main.cjs"], cwd: String(dir), env, stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      return parseFloat(stdout);
    }),
  );
  expect(withThreads - without).toBeLessThan(megabytes / 2);
});

describe("the same file in another graph or realm is another module", () => {
  for (const [kind, requireThere] of Object.entries({
    "Bun.ModuleGraph": `(await new Bun.ModuleGraph().import("./other.mjs")).load`,
    "ShadowRealm": `await new ShadowRealm().importValue(require.resolve("./other.mjs"), "load")`,
  }))
    prints(
      `so it makes no cycle with that of a ${kind}`,
      {
        "main.mjs": `
          globalThis.requireThere = ${requireThere};
          const threads = [new Thread(() => require("./a.cjs").sawAll), new Thread(() => require("./b.cjs").isDone)];
          print(await Promise.all(threads.map(thread => thread.asyncJoin())));`,
        "other.mjs": `export const load = () => void require("./a.cjs");`,
        "a.cjs": `
          if (globalThis.runs && !runs.a) {
            ran("a");
            signal("a");
            until("b");
            // Nothing would show that the other thread waits. The result does not depend on whether it has got that far.
            Bun.sleepSync(50);
            exports.sawAll = require("./b.cjs").isDone;
          }`,
        "b.cjs": `until("a"); signal("b"); requireThere(); exports.isDone = true;`,
      },
      [true, true],
    );

  prints(
    "so a thread that the file has started gets one namespace there",
    {
      "main.cjs": `
        if (typeof isInGraph === "undefined") {
          const graph = new Bun.ModuleGraph({ globals: { isInGraph: true } });
          onThread(async () => print((await graph.import(__filename)) === (await graph.import(__filename))));
        }`,
    },
    true,
  );
});

prints(
  "a disposed Bun.ModuleGraph gives up its places in the queue of a Lock",
  {
    "main.mjs": `
      const lock = new Lock(), graph = new Bun.ModuleGraph();
      const ask = () => void [lock.asyncHold(() => ran("graph")), lock.asyncHold().then(() => ran("graph"))];
      const holds = [1, 2].map(() => (graph.run(ask), lock.asyncHold(() => ran("host"))));
      graph.dispose();
      await Promise.all(holds);
      print(onThread(() => lock.hold(() => runs)));`,
  },
  { host: 2 },
);

prints(
  "a disposed Bun.ModuleGraph passes on the notification of a Condition",
  {
    "main.mjs": `
      const lock = new Lock(), condition = new Condition(), graph = new Bun.ModuleGraph();
      const wait = who => lock.hold(() => condition.asyncWait(lock)).then(release => (ran(who), release()));
      graph.run(() => void [wait("graph"), wait("graph")]);
      const host = wait("host");
      // The first one waits for the lock by the time that it is disposed.
      await lock.asyncHold(async () => {
        condition.notify();
        await new Promise(setImmediate);
        graph.dispose();
      });
      Bun.gc(true);
      onThread(() => condition.notify());
      await host;
      print(runs);`,
  },
  { host: 1 },
);

prints(
  "a Bun.ModuleGraph that is disposed between the notification and the lock passes it on",
  {
    "main.mjs": `
      const lock = new Lock(), condition = new Condition(), graph = new Bun.ModuleGraph();
      const wait = who => lock.hold(() => condition.asyncWait(lock)).then(release => (ran(who), release()));
      graph.run(() => void wait("graph"));
      const host = wait("host");
      await lock.asyncHold(async () => {
        condition.notify();
        await new Promise(setImmediate);
        graph.dispose();
      });
      await lock.asyncHold(() => {});
      const stillWaiting = condition.notifyAll();
      await host;
      print({ ...runs, stillWaiting });`,
  },
  { host: 1, stillWaiting: 0 },
);

test.concurrent.each([[[]], [["--isolate"]]])("module mocks in bun test %j", async flags => {
  using dir = tempDir("threads-modules-mocks", {
    "helpers.mjs": helpers,
    "a.mjs": `export const value = "real";`,
    "b.mjs": `export const value = "real";`,
    "uses.mjs": `export { value } from "./b.mjs";`,
    "mocks.test.js": `
      import "./helpers.mjs";
      import { expect, mock, test } from "bun:test";
      test("threads", async () => {
        mock.module("./a.mjs", () => (ran("a"), until("all", 4), { value: "a" }));
        mock.module("./b.mjs", async () => (ran("b"), await Bun.sleep(1), { value: "b" }));
        const load = async i => (i & 1 ? require("./a.mjs") : await import("./a.mjs")).value + (await import("./uses.mjs")).value;
        print([await Promise.all(inParallel(load)), await load(0), runs, onThread(() => caught(() => mock.module("./a.mjs", () => ({})))).name]);
      });`,
  });
  const { stdout, stderr, exitCode } = await spawn(String(dir), bunExe(), "test", ...flags, "./mocks.test.js");
  expect(stderr).toContain("1 pass");
  expect(stdout.split("\n").at(-1)).toBe(JSON.stringify([four("ab"), "ab", { a: 1, b: 1 }, "ConcurrentAccessError"]));
  expect(exitCode).toBe(0);
});

test.concurrent(
  "the chunks of a standalone executable",
  async () => {
    using dir = tempDir("threads-modules-standalone", {
      "helpers.mjs": helpers,
      "main.mjs": `
        import "./helpers.mjs";
        const load = async i => (await (i & 1 ? import("./a.mjs") : import("./b.mjs"))).value;
        const own = load(0);
        print([await Promise.all(inParallel(load)), await own, runs.a, runs.b, runs.shared]);`,
      "a.mjs": `import { one } from "./shared.mjs"; ran("a"); export const value = one() + 1;`,
      "b.mjs": `import { one } from "./shared.mjs"; ran("b"); export const value = one() + 2;`,
      "shared.mjs": `import { sep } from "node:path"; ran("shared"); until("all", 4); export function one() { return sep.length; }`,
    });
    const app = join(String(dir), isWindows ? "app.exe" : "app");
    const flags = ["--compile", "--bytecode", "--format=esm", "--splitting", "--outfile", app];
    expect(await spawn(String(dir), bunExe(), "build", ...flags, "main.mjs")).toMatchObject({ exitCode: 0 });
    expect(await spawn(String(dir), app)).toEqual({ stdout: "[[3,2,3,2],3,1,1,1]", stderr: "", exitCode: 0 });
  },
  60_000,
);

test.concurrent.each([
  ["the main thread", "install()"],
  ["another thread", "new Thread(install).join()"],
])("bun test --isolate forgets the require.extensions that %s has set", async (_, install) => {
  const file = `
    import { expect, test } from "bun:test";
    test("finds the defaults", () => {
      expect([require("./here.custom"), new Thread(() => require("./there.custom")).join()]).toEqual(["file", "file"]);
      const install = () => { require.extensions[".custom"] = module => (module.exports = "handler"); };
      ${install};
    });`;
  const text = `module.exports = "file";`;
  using dir = tempDir("threads-isolate-extensions", {
    "a.test.js": file,
    "b.test.js": file,
    "here.custom": text,
    "there.custom": text,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--isolate", "./a.test.js", "./b.test.js"],
    env: { ...bunEnv, BUN_JSC_useJSThreads: "1" },
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain(" 2 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
});

describe("a top-level await after the first Thread", () => {
  test.concurrent("bun test reports a file that never finishes loading", async () => {
    using dir = tempDir("threads-modules", {
      "a.test.js": `new Thread(() => {}).join(); await new Promise(() => {});`,
    });
    const { stderr, exitCode } = await spawn(String(dir), bunExe(), "test", "./a.test.js");
    expect(stderr).toContain("never finished loading");
    expect(exitCode).toBe(1);
  });

  prints(
    "one that never ends does not keep its module graph",
    {
      "main.mjs": /* js */ `
        onThread(() => {});
        const graphs = Array.from({ length: 10 }, () => {
          const graph = new Bun.ModuleGraph();
          graph.import(import.meta.dir + "/stuck.mjs");
          return new WeakRef(graph);
        });
        while (runs.stuck !== 10) await new Promise(setImmediate);
        let alive = 10;
        for (let i = 0; i < 10 && alive >= 5; i++) {
          await new Promise(setImmediate);
          Bun.gc(true);
          alive = graphs.filter(graph => graph.deref()).length;
        }
        print(alive < 5);`,
      "stuck.mjs": `ran("stuck"); await new Promise(() => {});`,
    },
    true,
  );

  for (const [importer, run] of [
    ["the main thread", "load()"],
    ["a Thread", "new Thread(load)"],
  ])
    for (const how of ["resolve", "reject"])
      prints(
        `${importer} stays alive for an import that another thread ${how}s as its last act`,
        {
          "main.mjs": /* js */ `
            globalThis.gate = Promise.withResolvers();
            new Thread(() => { until("waits"); Bun.gc(true); gate.${how}(1); });
            function load() {
              const { id } = Thread.current;
              const report = how => () => print([how, Thread.current.id === id]);
              import("./waits.mjs").then(report("resolve"), report("reject"));
            }
            ${run};`,
          "waits.mjs": `setImmediate(signal, "waits"); await gate.promise;`,
        },
        [how, true],
      );
});

describe("an import from before the first Thread settles on the main thread", () => {
  for (const [load, file] of [
    ["import", "waits.mjs"],
    ["import", "waits.plugin"],
    ["new Bun.ModuleGraph().import", "waits.mjs"],
  ])
    for (const how of ["resolve", "reject"])
      prints(
        `${load} of ${file}: ${how}`,
        {
          "main.mjs": /* js */ `
            const gate = Promise.withResolvers();
            globalThis.wait = () => (setImmediate(() => new Thread(() => gate.${how}({ contents: "", loader: "js" }))), gate.promise);
            Bun.plugin({ setup: build => void build.onLoad({ filter: /\\.plugin$/ }, wait) });
            const report = how => () => print([how, Thread.current.id]);
            ${load}(import.meta.dir + "/${file}").then(report("resolve"), report("reject"));`,
          [file]: `await wait();`,
        },
        [how, 0],
      );
});

describe("the main thread after the first Thread", () => {
  prints(
    "imports a file as an asset while a thread runs it",
    {
      "main.mjs": /* js */ `
        globalThis.done = [0];
        new Thread(() => require("./busy.cjs"));
        until("runs");
        print(typeof (await import("./busy.cjs", { with: { type: "file" } })).default);
        Atomics.store(done, 0, 1);`,
      "busy.cjs": `signal("runs"); while (!Atomics.load(done, 0)); exports.value = 1;`,
    },
    "string",
  );

  prints(
    "imports a file again while a thread runs it in another graph",
    {
      "main.mjs": /* js */ `
        await import("./busy.cjs");
        globalThis.done = [0];
        const graph = new Bun.ModuleGraph();
        new Thread(() => graph.import(import.meta.dir + "/busy.cjs"));
        until("runs");
        print((await import("./busy.cjs")).value);
        Atomics.store(done, 0, 1);`,
      "busy.cjs": `if (globalThis.done) for (signal("runs"); !Atomics.load(done, 0); ); exports.value = 1;`,
    },
    1,
  );

  for (const thrown of [{ code: 1 }, "text", 0])
    prints(
      `runs a file once that throws ${JSON.stringify(thrown)} and is imported twice by one load`,
      {
        "main.mjs": `onThread(() => {}); print([caught(() => require("./top.mjs")), runs]);`,
        "top.mjs": `import "./throws.cjs"; import "./a.cjs";`,
        "a.cjs": `caught(() => require("./b.mjs"));`,
        "b.mjs": `import "./throws.cjs";`,
        "throws.cjs": `ran("throws"); exports.value = 1; throw ${JSON.stringify(thrown)};`,
      },
      [thrown, { throws: 1 }],
    );

  for (const [how, expected] of [
    ["asyncJoin", 7],
    ["join", "Deadlock"],
  ])
    prints(
      `calls ${how}() on a thread that needs an import from before it`,
      {
        "main.mjs": /* js */ `
          globalThis.gate = Promise.withResolvers();
          import("./outer.mjs");
          while (!runs.inner) await new Promise(setImmediate);
          const load = () => (gate.resolve(), import("./outer.mjs").then(it => it.value, error => error.message.split(":")[0]));
          print(await new Thread(load).${how}());`,
        "outer.mjs": `export const { value } = await import("./inner.mjs");`,
        "inner.mjs": `ran("inner"); await gate.promise; export const value = 7;`,
      },
      expected,
    );

  prints(
    "leaves a module that it cannot require to the import that is loading it",
    {
      "main.mjs": `onThread(() => {}); require("./top.mjs"); print((await import("./b.cjs")).late);`,
      "top.mjs": `import("./x.mjs"); import("./b.cjs"); export {};`,
      "x.mjs": `import "./top.mjs"; import("./b.cjs"); await 0;`,
      "b.cjs": `caught(() => require("./x.mjs")); exports.late = 1;`,
    },
    1,
  );

  prints(
    "imports a file that has run while a thread runs it in another graph",
    {
      "main.mjs": /* js */ `
        const graph = new Bun.ModuleGraph();
        new Thread(() => (until("first"), graph.import(import.meta.dir + "/busy.cjs")));
        print((await import("./top.mjs")).value);
        Atomics.store(done, 0, 1);`,
      "top.mjs": `import "./first.mjs"; export { value } from "./busy.cjs";`,
      "first.mjs": `globalThis.done = [0]; signal("first"); until("runs");`,
      "busy.cjs": `if (globalThis.done) for (signal("runs"); !Atomics.load(done, 0); ); exports.value = 1;`,
    },
    1,
  );

  prints(
    "does not run a module early for a require() in its cycle",
    {
      "main.mjs": `onThread(() => {}); print((await import("./app.mjs")).port);`,
      "app.mjs": `import "./boot.cjs"; export const port = config.port;`,
      "boot.cjs": `require("./wire.mjs");`,
      "wire.mjs": `import "./setup.cjs"; import "./app.mjs";`,
      "setup.cjs": `try { require("./app.mjs"); } catch {} globalThis.config = { port: 80 };`,
    },
    80,
  );

  prints(
    "runs a file once that deletes itself from the cache and is imported back",
    {
      "main.mjs": `onThread(() => {}); await import("./a.cjs"); print(runs);`,
      "a.cjs": `ran("a"); delete require.cache[__filename]; require("./b.mjs");`,
      "b.mjs": `import "./a.cjs";`,
    },
    { a: 1 },
  );

  prints(
    "gets the error of a file that has thrown since it was fetched",
    {
      "main.mjs": `onThread(() => {}); print(caught(() => require("./both.mjs"))?.message);`,
      "both.mjs": `import "./first.cjs"; import "./throws.cjs";`,
      "first.cjs": `exports.error = onThread(() => caught(() => require("./throws.cjs")));`,
      "throws.cjs": `exports.value = 1; throw new Error("thrown");`,
    },
    "thrown",
  );

  prints(
    "runs a file again that was in the cache when it was fetched and has been deleted since",
    {
      "main.mjs": `require("./lib.cjs"); print([require("./both.mjs").value, runs]);`,
      "both.mjs": `import "./deletes.cjs"; export { value } from "./lib.cjs";`,
      "deletes.cjs": `onThread(() => delete require.cache[require.resolve("./lib.cjs")]);`,
      "lib.cjs": `ran("lib"); exports.value = 1;`,
    },
    [1, { lib: 2 }],
  );

  prints(
    "gets the exports of a file that a thread keeps reloading",
    {
      "main.mjs": `
        const path = require.resolve("./lib.cjs"), state = { isDone: false }, values = new Set();
        const thread = new Thread(() => {
          for (; !Atomics.load(state, "isDone"); signal("reloaded")) delete require.cache[path], require(path);
        });
        for (let round = 0; round < 40; round++) {
          until("reloaded", (runs.lib ?? 0) + 2);
          values.add((await import(path)).value);
        }
        Atomics.store(state, "isDone", true);
        thread.join();
        print([...values]);`,
      "lib.cjs": `ran("lib"); exports.value = 1;`,
    },
    [1],
  );

  for (const [file, end] of [
    ["a file", ""],
    ["a file that deletes itself", "delete require.cache[__filename];"],
  ])
    prints(
      `gets the exports of ${file} if a thread deletes it while it is imported again`,
      {
        "main.mjs": `
          const path = require.resolve("./lib.cjs");
          await import(path);
          const again = import(path);
          onThread(() => delete require.cache[path]);
          print([(await again).value, (await import(path)).value, runs]);`,
        "lib.cjs": `ran("lib"); exports.value = 1; ${end}`,
      },
      [1, 1, { lib: 2 }],
    );

  prints(
    "does not bring back the old text of a file that a thread replaces while it is imported again",
    {
      "main.mjs": `
        import { writeFileSync } from "node:fs";
        const path = require.resolve("./lib.cjs");
        await import(path);
        const again = import(path);
        onThread(() => (writeFileSync(path, "exports.value = 2;"), delete require.cache[path]));
        await again;
        print([require(path).value, (await import(path)).value]);`,
      "lib.cjs": `exports.value = 1;`,
    },
    [2, 2],
  );

  prints(
    "asks an asynchronous plugin once for a module that it cannot require",
    {
      "main.mjs": /* js */ `
        onThread(() => {});
        Bun.plugin({ setup: build => void build.onLoad({ filter: /\\.plugin$/ }, () => (ran("plugin"), new Promise(() => {}))) });
        print([caught(() => require("./lib.mjs")).name, runs]);`,
      "lib.mjs": `import "./text.plugin";`,
      "text.plugin": "",
    },
    ["TypeError", { plugin: 1 }],
  );
});

for (const [builtin, member, type] of [
  ["assert", "CallTracker", "function"],
  ["repl", "REPLServer", "function"],
  ["tls", "rootCertificates", "object"],
  ...["default", "system", "extra"].map(type => ["tls", `getCACertificates("${type}")`, "object"]),
])
  prints(
    `threads that first read ${builtin}.${member} at once get the same`,
    {
      "main.mjs": /* js */ `
        const builtin = require("node:${builtin}");
        print(Array.from(new Set(inParallel(() => (until("all", 4), builtin.${member}))), value => typeof value));`,
    },
    [type],
  );

prints(
  "imports run a file once that is in a cycle across two threads and throws",
  {
    "main.mjs": /* js */ `
        globalThis.first = new Thread(() => require("./a.cjs"));
        until("a");
        inParallel(() => import("./b.cjs").catch(() => {}));
        first.join();
        print(runs);`,
    // Nothing tells when the other threads have begun to wait.
    "a.cjs": `signal("a"); until("b"); caught(() => require("./b.cjs")); Bun.sleepSync(20);`,
    "b.cjs": `if (Thread.current !== first) ran("b"); signal("b"); until("all", 4); Bun.sleepSync(20); require("./a.cjs"); throw 1;`,
  },
  { b: 1 },
);

prints(
  "a thread waits for a module that has imported its starter only since",
  {
    "main.mjs": `
      new Thread(() => import("./starter.mjs"));
      until("begun");
      import("./parent.mjs");`,
    "starter.mjs": `
      await 0;
      new Thread(async () => (until("parent"), print((await import("./parent.mjs")).value)));
      await new Promise(resolve => setImmediate(() => (signal("begun"), until("sibling"), resolve())));
      new Thread(() => {});
      signal("started");
      until("parent waits");
      require("./other.cjs");
      new Thread(() => {});`,
    "parent.mjs": `
      import "./starter.mjs";
      import "./sibling.mjs";
      signal("parent");
      for (let turns = 0; turns < 100; turns++) await Bun.sleep(1);
      export const value = "done";`,
    "sibling.mjs": `signal("sibling"); until("started"); setImmediate(signal, "parent waits");`,
    "other.cjs": `exports.a = Math.random();`,
  },
  "done",
);

// With a claim for each turn, the end of the Worker would overflow its stack.
test("two modules keep resuming each other on new threads", async () => {
  const loop = `for (let i = 0; i < ${isASAN || isDebug ? 2000 : 200_000}; i++) { start(); await pass(); }`;
  using dir = tempDir("threads-modules", {
    "main.mjs": `new Worker("./worker.mjs").addEventListener("close", event => console.log(event.code));`,
    "worker.mjs": `await Promise.all([import("./a.mjs"), import("./b.mjs")]);`,
    "a.mjs": `import { end, pass, start } from "./turns.mjs"; await 0; ${loop} end();`,
    "b.mjs": `import { other, pass, start } from "./turns.mjs"; do await Bun.sleep(1); while (!other); ${loop}`,
    "turns.mjs": `
      export let other, box;
      export function start() {
        const own = (box = { resume: null });
        if (other) new Thread(() => (Atomics.wait(own, "resume", null), own.resume()));
      }
      export const pass = () => ({
        then(resume) {
          const [earlier, own] = [other, box];
          other = resume;
          if (earlier) Atomics.store(own, "resume", earlier), Atomics.notify(own, "resume");
        },
      });
      export const end = () => other();`,
  });
  expect(await spawn(String(dir), bunExe(), "main.mjs")).toEqual({ stdout: "0", stderr: "", exitCode: 0 });
}, 120_000);

prints(
  "starting a thread after a top-level await takes no longer for every earlier load",
  {
    "main.mjs": `
      const path = require.resolve("./starts.cjs");
      const fastest = [Infinity, Infinity];
      for (const phase of [0, 1]) {
        for (let i = 0; i < 200; i++) {
          await 0;
          const start = Bun.nanoseconds(), thread = new Thread(() => {});
          fastest[phase] = Math.min(fastest[phase], Bun.nanoseconds() - start);
          thread.join();
        }
        for (let i = 0; !phase && i < ${isASAN || isDebug ? 100 : 10_000}; i++) require(path), delete require.cache[path];
      }
      print(fastest[1] < fastest[0] * 5 + 2000 || fastest);`,
    "starts.cjs": `new Thread(() => {}).join();`,
  },
  true,
);

prints(
  "threads that import the source of a module at once get the same WebAssembly.Module",
  {
    "main.mjs": `
      const bytes = "0061736d0100000001070160027f7f017f030201000707010361646400000a09010700200020016a0b";
      require("node:fs").writeFileSync("add.wasm", Buffer.from(bytes, "hex"));
      const seen = new Set();
      for (let round = 1; round <= 20; round++) {
        const threads = start(async i => {
          until("all", 4 * round);
          const source = await import.source("./add.wasm?" + round);
          const code = await import.source("./dep.mjs?" + round).catch(error => error.code);
          return { source, code, sum: new WebAssembly.Instance(source).exports.add(i, 1) };
        });
        const results = await Promise.all(threads.map(thread => thread.asyncJoin()));
        const distinct = key => [...new Set(results.map(result => result[key]))];
        seen.add([distinct("source").length, distinct("sum"), distinct("code")].join(" "));
      }
      print([...seen, runs]);`,
    "dep.mjs": `ran("dep");`,
  },
  ["1 1,2,3,4 ERR_SOURCE_PHASE_NOT_DEFINED", {}],
);

prints(
  "threads that call import.defer() at once evaluate the module once, at the first read",
  {
    "main.mjs": `
      const threads = start(() => (until("all", 4), import.defer("./dep.mjs")));
      const namespaces = await Promise.all(threads.map(thread => thread.asyncJoin()));
      print([new Set(namespaces).size, { ...runs }, inParallel(i => namespaces[i].value), runs]);`,
    "dep.mjs": `ran("dep"); until("all", 8); export const value = 42;`,
  },
  [1, {}, [42, 42, 42, 42], { dep: 1 }],
);

prints(
  "import.source() in a context rejects an object that another thread is changing",
  {
    "main.mjs": `
      import vm from "node:vm";
      const keys = Array.from({ length: 300 }, () => Symbol()), state = { object: {}, done: 0 }, codes = new Set();
      const thread = new Thread(() => {
        signal("started");
        while (!Atomics.load(state, "done")) {
          const object = (state.object = {});
          for (const key of keys) object[key] = state;
          for (const key of keys) delete object[key];
        }
      });
      until("started");
      const options = { importModuleDynamically: () => state.object };
      const load = vm.compileFunction('return import.source("x")', [], options);
      for (let i = 0; i < ${isASAN || isDebug ? 500 : 20_000}; i++) codes.add(await load().catch(error => error.code));
      Atomics.store(state, "done", 1);
      thread.join();
      print([...codes]);`,
  },
  ["ERR_VM_MODULE_NOT_MODULE"],
);

describe("a file that is required as a path and imported", () => {
  const importedTwice = (result: string) => `
    const path = require("./file.cjs", { type: "file" });
    // Its names are listed after it has run and before it has a record.
    const main = Thread.current;
    const letMainImport = () => Thread.current === main || (signal("has run"), until("imported"));
    globalThis.slow = exports => new Proxy(exports, { ownKeys: it => (letMainImport(), Reflect.ownKeys(it)) });
    const other = new Thread(() => import("./file.cjs"));
    until("has run");
    import("./file.cjs").then(async ours => {
      signal("imported");
      const theirs = await other.join();
      print(${result});
    });`;

  prints(
    "runs once for two threads",
    {
      "main.cjs": importedTwice(`[runs, ours.value, theirs.value, require("./file.cjs") === path]`),
      "file.cjs": `ran("file"); module.exports = slow({ value: 1 });`,
    },
    [{ file: 1 }, 1, 1, true],
  );

  prints(
    "runs once if it assigns to module.filename",
    {
      "main.cjs": importedTwice(`[runs, ours.value, theirs.value]`),
      "file.cjs": `ran("file"); module.filename = "other.cjs"; module.exports = slow({ value: 1 });`,
    },
    [{ file: 1 }, 1, 1],
  );

  test.concurrent("keeps no more of its text once a thread has started", async () => {
    const megabytes = 64;
    const text = `// @bun @bun-cjs\n(function(exports) { exports.value = 1; /* ${Buffer.alloc(2 ** 22, "x")} */ })`;
    using dir = tempDir("threads-modules-text", {
      "main.cjs": `
        const rss = () => (Bun.gc(true), process.memoryUsage.rss() / 2 ** 20);
        if (process.argv[2] === "thread") new Thread(() => {}).join();
        (async () => {
          const before = rss();
          for (let i = 0; i < ${megabytes / 4}; i++) {
            const { value } = await import(require("./file" + i + ".cjs", { type: "file" }));
            if (value !== 1) throw new Error("the file has not run");
            rss();
          }
          console.log(rss() - before);
        })();`,
      ...Object.fromEntries(Array.from({ length: megabytes / 4 }, (_, i) => [`file${i}.cjs`, text])),
    });
    const [withThread, without] = await Promise.all(
      ["thread", "none"].map(async mode => {
        const env = withoutAsanQuarantine({ ...bunEnv, BUN_JSC_useJSThreads: "1" });
        await using proc = Bun.spawn({ cmd: [bunExe(), "main.cjs", mode], cwd: String(dir), env, stderr: "pipe" });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
        return parseFloat(stdout);
      }),
    );
    expect(withThread - without).toBeLessThan(megabytes / (isASAN || isDebug ? 2 : 3));
  });

  prints(
    "keeps its source map",
    {
      "main.cjs": importedTwice(`[ours.wasMapped, ours.isMapped()]`),
      // The map that has been read stays in use, unless the second import replaces it.
      "file.cjs": `// @bun @bun-cjs
(function(exports, require, module, __filename) { const isMapped = () => new Error().stack.includes("original.js");
  module.exports = slow({ wasMapped: isMapped(), isMapped });
  require("node:fs").rmSync(__filename + ".map", { force: true });
})
//# sourceMappingURL=file.cjs.map`,
      "file.cjs.map": JSON.stringify({ version: 3, sources: ["original.js"], sourcesContent: [""], mappings: ";AAAA" }),
    },
    [true, true],
  );

  prints(
    "rejects every import if it throws",
    {
      "main.cjs": `
        const path = require("./file.cjs", { type: "file" });
        const load = options => import(path, options).then(() => "loaded", error => error.message);
        Promise.all(inParallel(() => load())).then(async all => print([all, await load({ with: { type: "js" } })]));`,
      "file.cjs": `exports.value = 1; until("all", 4); throw new Error("thrown");`,
    },
    [four("thrown"), "thrown"],
  );

  prints(
    "has its exports if another thread evicts and requires it after the fetch",
    {
      "main.cjs": `require("./both.mjs");`,
      "both.mjs": `import "./evict.cjs"; import * as file from "./file.cjs"; print(Object.keys(file));`,
      "evict.cjs": `
        const path = require.resolve("./file.cjs");
        onThread(() => (delete require.cache[path], require(path, { type: "file" })));`,
      "file.cjs": `exports.value = 1;`,
    },
    ["default", "value"],
  );

  for (const [name, then] of [
    ["evicted", ""],
    ["evicted and required again", `require("./file.cjs", { type: "file" });`],
  ]) {
    prints(
      `has its exports and its id if it is ${name} after a fetch in a cycle`,
      {
        "main.cjs": `onThread(() => {}); require("./file.cjs");`,
        "file.cjs": `
        ran("file");
        exports.value = [runs.file, module.id === __filename];
        if (runs.file === 1) {
          delete require.cache[__filename];
          require(__filename, { type: "file" });
          print(require("./back.mjs").value);
        }`,
        "back.mjs": `import "./evict.cjs"; export { value } from "./file.cjs";`,
        "evict.cjs": `exports.value = 1; for (const key of Object.keys(require.cache)) delete require.cache[key]; ${then}`,
      },
      [2, true],
    );
  }

  prints(
    "does not run inside itself on the main thread",
    {
      "main.cjs": `onThread(() => {}); import("./file.cjs").then(() => print(runs));`,
      "file.cjs": `
        ran("file");
        delete require.cache[__filename];
        exports.path = require(__filename, { type: "file" });
        require("./back.mjs");`,
      "back.mjs": `import "./file.cjs";`,
    },
    { file: 1 },
  );

  prints(
    "is not mistaken for another with the same entry in require.cache",
    {
      "main.cjs": `
        onThread(() => {});
        const a = require("./a.cjs", { type: "file" }), b = require.resolve("./b.cjs");
        require.cache[b] = require.cache[a];
        import(b).then(async ({ name }) => print([name, (await import(a)).name]));`,
      "a.cjs": `exports.name = "a";`,
      "b.cjs": `exports.name = "b";`,
    },
    ["b", "a"],
  );

  prints(
    "is not shared with a graph that has the same entry in its require.cache",
    {
      "main.cjs": `
        onThread(() => {});
        const path = require("./file.cjs", { type: "file" }), graph = new Bun.ModuleGraph();
        graph.import(require.resolve("./cache.cjs")).then(async ({ cache }) => {
          cache[path] = require.cache[path];
          const theirs = await graph.import(path), ours = await import(path);
          print([theirs.value, ours.value, theirs.default === ours.default]);
        });`,
      "cache.cjs": `exports.cache = require.cache;`,
      "file.cjs": `exports.value = 1;`,
    },
    [1, 1, false],
  );

  prints(
    "runs again for its import of itself if it throws",
    {
      "main.cjs": `
        onThread(() => {});
        require("./file.cjs", { type: "file" });
        caught(() => require("./outer.mjs"));
        inner.then(Object.keys, error => error.message).then(result => print([runs, result]));`,
      "outer.mjs": `import "./file.cjs";`,
      "file.cjs": `ran("file"); globalThis.inner ??= import(__filename, { with: { type: "js" } }); throw new Error("thrown");`,
    },
    [{ file: 2 }, "thrown"],
  );

  prints(
    "does not run again on a thread that starts later",
    {
      "main.cjs": `
        const path = require("./file.cjs", { type: "file" });
        Promise.all([import(path), import(path)]).then(async ([ours]) => {
          const theirs = await onThread(() => import(path, { with: { type: "js" } }));
          print([runs, theirs.value, theirs.default === ours.default]);
        });`,
      "file.cjs": `ran("file"); exports.value = 1;`,
    },
    [{ file: 1 }, 1, true],
  );

  prints(
    "keeps its source map if it is fetched twice before the first thread starts",
    {
      "main.cjs": `require("./file.cjs", { type: "file" }); require("./all.mjs");`,
      "all.mjs": `
        import "./start.cjs";
        import a from "./file.cjs";
        import b from "./file.cjs" with { type: "js" };
        print([a, b].map(error => error().stack.includes("original.js")));`,
      "start.cjs": `module.exports = onThread(() => {});`,
      "file.cjs": `// @bun @bun-cjs
(function(exports, require, module) { module.exports = () => new Error(); })
//# sourceMappingURL=file.cjs.map`,
      "file.cjs.map": JSON.stringify({ version: 3, sources: ["original.js"], sourcesContent: [""], mappings: ";AAAA" }),
    },
    [true, true],
  );
});

describe("the main thread's import of a file that a thread is running", () => {
  // Spinning keeps the thread on a VM of its own, and is never taken for a deadlock.
  const prelude = `
    globalThis.state = { hasBegun: false, isImported: false, isReady: false };
    globalThis.spinUntil = name => { while (!Atomics.load(state, name)) if (performance.now() > 60_000) process.exit(2); };
    const begin = fn => {
      const thread = new Thread(async () => { try { return await fn(); } finally { Atomics.store(state, "hasBegun", true); } });
      return spinUntil("hasBegun"), thread;
    };`;
  const cases = [
    ["required", "file.cjs", `require(path)`, `import(path)`, ""],
    ["required as TypeScript", "file.cts", `require(path)`, `import(path)`, ""],
    ["imported", "file.cjs", `import(path)`, `import(path)`, ""],
    ["required in a graph", "file.cjs", `inGraph(path)`, `graph.import(path)`, ""],
    [
      "given to require.extensions",
      "file.cjs",
      `require.extensions[".js"](require.cache[path] = new (require("node:module"))(path), path)`,
      `import(path)`,
      "",
    ],
    ["about to throw", "file.cjs", `caught(() => require(path))`, `import(path)`, `throw new Error();`],
  ];
  for (const [name, file, theirs, ours, end] of cases) {
    prints(
      `ends with a whole run of one without exports that is ${name}`,
      {
        "main.mjs": `${prelude}
          const path = require.resolve("./${file}"), graph = new Bun.ModuleGraph();
          const { inGraph } = await graph.import(require.resolve("./graph.cjs"));
          const thread = begin(() => ${theirs});
          await ${ours};
          print(state.isReady);
          Atomics.store(state, "isImported", true);
          await thread.join();`,
        "graph.cjs": `exports.inGraph = path => require(path);`,
        [file]: `if (!Atomics.exchange(state, "hasBegun", true)) { spinUntil("isImported"); ${end} } state.isReady = true;`,
      },
      true,
    );
  }

  prints(
    "does not wait for a deferred one with exports",
    {
      "main.mjs": `${prelude}
        let thread;
        const onResolve = () => void (thread ??= begin(() => require("./file.cts").value));
        Bun.plugin({ setup: build => void build.onResolve({ filter: /last.mjs$/ }, onResolve) });
        await import("./app.mjs");
        Atomics.store(state, "isImported", true);
        print(await thread.join());`,
      "app.mjs": `import defer * as file from "./file.cts"; import "./last.mjs"; export const get = () => file.value;`,
      "last.mjs": `export {};`,
      "file.cts": `Atomics.store(state, "hasBegun", true); spinUntil("isImported"); export const value = 1;`,
    },
    1,
  );
});

prints(
  "an import does not run a .cjs file without exports that a thread has run",
  {
    "main.mjs": `onThread(() => require("./file.cjs")); await import("./file.cjs"); print(runs);`,
    "file.cjs": `ran("file");`,
  },
  { file: 1 },
);

prints(
  "require() of a module that is being loaded does not run it before an import that a thread begins during the link",
  {
    "main.mjs": `
      import fs from "node:fs";
      // Nothing shows that the thread has come to wait for c.cjs, so this gives it time to.
      Object.defineProperty(fs, "ReadStream", { get: () => (signal("links"), until("runs"), Bun.sleepSync(100)) });
      new Thread(() => (until("links"), import("./d2.mjs")));
      print(require("./outer.mjs").copy);`,
    "outer.mjs": `export { copy } from "./b.mjs"; import "./m1.mjs";`,
    ...Object.fromEntries([1, 2, 3].map(i => [`m${i}.mjs`, `import "./m${i + 1}.mjs";`])),
    "m4.mjs": `import "./c.cjs";`,
    "c.cjs": `caught(() => require("./b.mjs"));`,
    "b.mjs": `import { ReadStream } from "node:fs"; import { value } from "./d2.mjs"; export const copy = value, stream = ReadStream;`,
    "d2.mjs": `import "./d3.mjs"; signal("runs"); require("./c.cjs"); export var value = Number("1");`,
    "d3.mjs": `import "./d4.mjs";`,
    "d4.mjs": `export {};`,
  },
  1,
);

prints(
  "a thread that gets the same promise from onLoad() leaves the main thread's pending import alone",
  {
    "main.mjs": `
      const [first, shared] = [Promise.withResolvers(), Promise.withResolvers()], calls = [0, 0, 0], imported = [0];
      const callbacks = [
        call => (call === 0 ? first.promise : undefined),
        () => shared.promise,
        call => {
          // This wait times out if the main thread waits for this load.
          if (call === 0) signal("last"), Atomics.wait(imported, 0, 0, 200);
          return { contents: 'export default "plugin"', loader: "js" };
        },
      ];
      Bun.plugin({ setup: build => callbacks.forEach((it, i) => build.onLoad({ filter: /loaded/ }, () => it(calls[i]++))) });
      const poll = async isDone => { while (!isDone()) await new Promise(setImmediate); };

      const ofMain = import("./top.mjs");
      await poll(() => calls[0]);
      first.resolve();
      caught(() => require("./loaded.js"));
      const thread = new Thread(async () => {
        const ofThread = import("./loaded.js");
        await poll(() => calls[1] === 2);
        shared.resolve();
        return ofThread;
      });
      until("last");
      const found = await ofMain.then(it => it.default, String);
      Atomics.store(imported, 0, 1), Atomics.notify(imported, 0);
      print([found, (await thread.asyncJoin()).default]);`,
    "top.mjs": `export { default } from "./loaded.js";`,
    "loaded.js": `export default "disk";`,
  },
  ["plugin", "plugin"],
);

prints(
  "a package's main file that is written late is found while threads miss other files of the package",
  {
    "main.cjs": `
      const { mkdirSync, writeFileSync } = require("node:fs");
      const count = ${isDebug || isWindows ? 30 : 300}, state = { i: 0 };
      for (let i = 0; i < count; i++) {
        mkdirSync("node_modules/p" + i + "/lib", { recursive: true });
        writeFileSync("node_modules/p" + i + "/package.json", '{ "main": "lib/late.js" }');
      }
      const misses = name => !!caught(() => require.resolve(name));
      const threads = start(() => { for (let i; (i = Atomics.load(state, "i")) < count; ) misses("p" + i + "/absent.js"); });
      until("all", 4);
      let missed = 0;
      for (let i = 0; i < count; Atomics.store(state, "i", ++i)) {
        misses("p" + i);
        writeFileSync("node_modules/p" + i + "/lib/late.js", "");
        missed += misses("p" + i);
      }
      threads.forEach(thread => thread.join());
      print(missed);`,
  },
  0,
);

prints(
  "threads import file: URLs with queries at once",
  {
    "main.mjs": `
      const threads = start(async thread => {
        const load = i => import(new URL("./file.cjs?" + thread + "-" + i, import.meta.url).href);
        until("all", 4);
        const loaded = await Promise.all(Array.from({ length: ${isDebug ? 100 : 600} }, (_, i) => load(i)));
        return loaded.every(it => it.value === 1);
      });
      print([await Promise.all(threads.map(thread => thread.asyncJoin())), runs]);`,
    "file.cjs": `ran("file"); exports.value = 1;`,
  },
  [four(true), { file: 1 }],
);

describe("syncBuiltinESMExports()", () => {
  const imports = `import os, { hostname } from "node:os"; import { syncBuiltinESMExports } from "node:module";`;

  prints(
    "does not store an older value over that of another thread's call",
    {
      "main.mjs": `${imports}
        const synced = [0];
        // The other call has to wait for this one, which nothing shows. So this wait times out.
        const get = () => (signal("read"), Atomics.wait(synced, 0, 0, 100), "old");
        Object.defineProperty(os, "hostname", { get });
        const thread = new Thread(syncBuiltinESMExports);
        until("read");
        Object.defineProperty(os, "hostname", { value: "new" });
        syncBuiltinESMExports();
        Atomics.store(synced, 0, 1), Atomics.notify(synced, 0);
        thread.join();
        print(hostname);`,
    },
    "new",
  );

  prints(
    "keeps a mock that another thread installs meanwhile",
    {
      "main.mjs": `${imports}
        import { mock } from "bun:test";
        const main = Thread.current;
        Object.defineProperty(os, "hostname", { get: () => (Thread.current !== main && (signal("read"), until("mocked")), "patched") });
        const thread = new Thread(syncBuiltinESMExports);
        until("read");
        mock.module("node:os", () => ({ hostname: "mock" }));
        signal("mocked");
        thread.join();
        print(hostname);`,
    },
    "mock",
  );
});
