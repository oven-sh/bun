// CommonJS files run in the order in which the import statements stand, like in Node.js, however long each takes to transpile.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// Transpiling this takes longer than loading every other file here.
const long = Array.from({ length: 6000 }, (_, i) => `function f${i}(a, b) { return a * ${i} + b; }`).join("\n");
const says = (name: string) => `console.log("${name}"); exports.value = "${name}";\n`;

// What an import() leads to gets its place when its module has been transpiled, and of two modules that are transpiled at the same time either can
// be through first. So the second import() begins when the first one has led to begins.cjs, which has no CommonJS file before it.
const secondBegins = {
  "main.mjs": `await Promise.all([import("./first.mjs"), import("./later.mjs")]);`,
  "later.mjs": `while (!globalThis.begins) await new Promise(setImmediate); await import("./second.mjs");`,
  "begins.cjs": `globalThis.begins = true; exports.value = 1;`,
};

// The loader can have the text of b.cjs before a.cjs runs, which takes it out of require.cache, as tests do to load a module again.
const usesB = { "b.cjs": says("b"), "module.mjs": `import b from "./b.cjs"; console.log(b.value + b.value);` };
const idOfB = `const id = require.resolve("./b.cjs");`;
const replacesB = `${idOfB} require.cache[id] = { id, filename: id, loaded: true, exports: { value: "other" } };`;
const readsBAfterwards = `
  import { createRequire } from "node:module";
  import b from "./b.cjs";
  const require = createRequire(import.meta.url);
  console.log(b.value + b.value);
  console.log(require.cache[require.resolve("./b.cjs")].exports.value);
  console.log(require("./b.cjs").value);
`;
const programsThatTakeBOut: [title: string, files: Record<string, string>, printed: string][] = [
  ["deletes it", { ...usesB, "a.cjs": says("a") + `delete require.cache[require.resolve("./b.cjs")];` }, "a b bb"],
  ["replaces it", { ...usesB, "a.cjs": says("a") + replacesB }, "a b bb"],
  [
    "replaces it with an object that require() gets afterwards",
    { "a.cjs": says("a") + replacesB, "b.cjs": says("b"), "module.mjs": readsBAfterwards },
    "a b bb other other",
  ],
  [
    "deletes it after a require()",
    { ...usesB, "a.cjs": says("a") + `${idOfB} require(id); delete require.cache[id];` },
    "a b b bb",
  ],
].flatMap(([title, files, printed]) => [
  [`behind one that ${title}`, { ...files, "main.mjs": `import "./a.cjs"; ${files["module.mjs"]}` }, printed],
  [
    `below a module behind one that ${title}`,
    { ...files, "main.mjs": `import "./a.cjs"; import "./module.mjs";` },
    printed,
  ],
]);

const programs: [title: string, files: Record<string, string>, printed: string][] = [
  ...programsThatTakeBOut,
  [
    "one that was replaced and that a file it requires requires back",
    {
      "main.mjs": `import "./a.cjs"; import b from "./b.cjs"; console.log(b.value + b.value);`,
      "a.cjs": says("a") + replacesB,
      "b.cjs": `require("./c.cjs"); console.log(require(__filename).value);` + says("b"),
      "c.cjs": `console.log(require("./b.cjs").value);` + says("c"),
    },
    "a other c other b bb",
  ],
  [
    "one that was replaced and that a module it requires imports back",
    {
      "main.mjs": `import "./a.cjs"; import b from "./b.cjs"; console.log(b.value + b.value);`,
      "a.cjs": says("a") + replacesB,
      "b.cjs": says("b") + `require("./c.mjs");`,
      "c.mjs": `import b from "./b.cjs"; console.log("c" + b.value);`,
    },
    "a b cb bb",
  ],
  [
    "one that deletes itself and that a module it requires imports back",
    {
      "main.mjs": `import "./a.cjs"; import b from "./b.cjs"; console.log(b.value + b.value);`,
      "a.cjs": says("a"),
      "b.cjs": says("b") + `delete require.cache[__filename]; require("./c.mjs");`,
      "c.mjs": `import b from "./b.cjs"; console.log("c" + b.value);`,
    },
    "a b cb bb",
  ],
  [
    "one that was replaced and that throws",
    {
      "main.mjs": `
        import { createRequire } from "node:module";
        await import("./module.mjs").catch(error => console.log(error.message));
        console.log(createRequire(import.meta.url)("./b.cjs").value);
      `,
      "module.mjs": `import "./a.cjs"; import "./b.cjs";`,
      "a.cjs": says("a") + replacesB,
      "b.cjs": `exports.value = "b"; throw new Error("b");`,
    },
    "a b other",
  ],
  [
    "two files",
    { "main.mjs": `import "./a.cjs"; import "./b.cjs";`, "a.cjs": says("a") + long, "b.cjs": says("b") },
    "a b",
  ],
  [
    "with names",
    {
      "main.mjs": `import { value as a } from "./a.cjs"; import b from "./b.cjs"; console.log(a + b.value);`,
      "a.cjs": says("a") + long,
      "b.cjs": says("b"),
    },
    "a b ab",
  ],
  [
    "one of them exported again",
    {
      "main.mjs": `import "./a.cjs"; export { value } from "./b.cjs"; import "./c.cjs"; export * from "./d.cjs";`,
      "a.cjs": says("a"),
      "b.cjs": says("b") + long,
      "c.cjs": says("c") + long,
      "d.cjs": says("d"),
    },
    "a b c d",
  ],
  [
    "behind an ES module",
    {
      "main.mjs": `import "./module.mjs"; import "./c.cjs";`,
      "module.mjs": `import "./below.mjs"; import "./b.cjs";\n` + long,
      "below.mjs": `import "./a.cjs";\n` + long,
      "a.cjs": says("a") + long,
      "b.cjs": says("b"),
      "c.cjs": says("c"),
    },
    "a b c",
  ],
  [
    "one that two ES modules import",
    {
      "main.mjs": `import "./first.mjs"; import "./b.cjs"; import "./second.mjs";`,
      "first.mjs": `import "./a.cjs";\n` + long,
      "second.mjs": `import "./a.cjs";`,
      "a.cjs": says("a"),
      "b.cjs": says("b"),
    },
    "a b",
  ],
  [
    "in a cycle",
    {
      "main.mjs": `import "./first.mjs"; import "./b.cjs";`,
      "first.mjs": `import "./second.mjs";\n` + long,
      "second.mjs": `import "./first.mjs"; import "./b.cjs"; import "./a.cjs"; import "./main.mjs";`,
      "a.cjs": says("a"),
      "b.cjs": says("b") + long,
    },
    "b a",
  ],
  [
    "a new one in front of one that the importer asks for too",
    {
      "main.mjs": `import "./module.mjs"; import "./b.cjs";`,
      "module.mjs": `import "./a.cjs"; import "./b.cjs";`,
      "a.cjs": says("a") + long,
      "b.cjs": says("b"),
    },
    "a b",
  ],
  [
    "below a module that a slower one imports too",
    {
      "main.mjs": `import "./slow.mjs"; import "./fast.mjs"; import "./last.mjs";`,
      "slow.mjs": `import "./shared.mjs";\n` + long,
      "fast.mjs": `import "./b.cjs"; import "./a.cjs";`,
      "last.mjs": `import "./shared.mjs";`,
      "shared.mjs": `import "./a.cjs";`,
      "a.cjs": says("a"),
      "b.cjs": says("b"),
    },
    "a b",
  ],
  [
    "behind import()",
    {
      "main.mjs": `await import("./module.mjs");`,
      "module.mjs": `import "./a.cjs"; import "./b.cjs";`,
      "a.cjs": says("a") + long,
      "b.cjs": says("b"),
    },
    "a b",
  ],
  [
    "one that two import() calls lead to",
    {
      ...secondBegins,
      "first.mjs": `import "./begins.cjs"; import "./slow.cjs"; import "./polyfill.cjs";`,
      "second.mjs": `import "./polyfill.cjs"; import "./library.cjs";`,
      "slow.cjs": says("slow") + long + long,
      "polyfill.cjs": says("polyfill"),
      "library.cjs": says("library"),
    },
    "slow polyfill library",
  ],
  [
    "one that two import() calls lead to through an ES module",
    {
      ...secondBegins,
      "first.mjs": `import "./begins.cjs"; import "./slow.cjs"; import "./module.mjs";`,
      "second.mjs": `import "./module.mjs"; import "./requires.cjs";`,
      "module.mjs": `import "./polyfill.cjs";`,
      "slow.cjs": says("slow") + long + long,
      "polyfill.cjs": says("polyfill"),
      "requires.cjs": `require("./library.cjs"); exports.value = 1;`,
      "library.cjs": says("library"),
    },
    "slow polyfill library",
  ],
  [
    "one that the second import() leads to without what the first has before it",
    {
      ...secondBegins,
      "first.mjs": `import "./begins.cjs"; import "./polyfill.cjs"; import "./library.cjs";`,
      "second.mjs": `import "./library.cjs"; import "./last.cjs";`,
      "polyfill.cjs": says("polyfill") + long + long,
      "library.cjs": says("library"),
      "last.cjs": says("last"),
    },
    "polyfill library last",
  ],
  [
    "one that a CommonJS file import()s while the files behind it are transpiled",
    {
      "main.mjs": `import "./a.cjs"; import "./setup.cjs"; import "./b.cjs";`,
      "a.cjs": says("a") + `import("./lazy.mjs");`,
      "setup.cjs": says("setup") + long,
      "b.cjs": says("b"),
      "lazy.mjs": `import "./b.cjs";`,
    },
    "a setup b",
  ],
  [
    "one that import() in a timer, nextTick() and then() leads to",
    {
      "main.mjs": `import "./a.cjs"; import "./setup.cjs"; import "./b.cjs";`,
      "a.cjs":
        says("a") +
        `setTimeout(() => import("./lazy1.mjs")); process.nextTick(() => import("./lazy2.mjs")); Promise.resolve().then(() => import("./lazy3.mjs"));`,
      "setup.cjs": says("setup") + long + long,
      "b.cjs": says("b"),
      "lazy1.mjs": `import "./b.cjs";`,
      "lazy2.mjs": `import "./b.cjs";`,
      "lazy3.mjs": `import "./b.cjs";`,
    },
    "a setup b",
  ],
  [
    "behind an import() that fails",
    {
      "main.mjs": `await Promise.all([import("./first.mjs").catch(() => {}), import("./missing.mjs").catch(() => {}), import("./second.mjs")]);`,
      "first.mjs": `import "./broken.mjs"; import "./polyfill.cjs"; import "./last.cjs";`,
      "missing.mjs": `import "./not-there.cjs"; import "./polyfill.cjs";`,
      "second.mjs":
        `import "./polyfill.cjs"; import "./library.cjs";
` + long,
      "broken.mjs":
        long +
        `
let let = ;`,
      "polyfill.cjs": says("polyfill"),
      "library.cjs": says("library"),
      "last.cjs": `exports.value = 1;`,
    },
    "polyfill library",
  ],
  [
    "behind a cycle that two import() calls lead to",
    {
      ...secondBegins,
      "first.mjs": `import "./b.mjs"; import "./d.mjs"; import "./begins.cjs"; import "./e.cjs";`,
      "b.mjs": `import "./c.mjs"; import "./first.mjs";`,
      "c.mjs": `import "./b.mjs";`,
      "d.mjs": `import "./c.mjs";`,
      "second.mjs": `import "./d.mjs"; import "./f.cjs";`,
      "e.cjs": says("e") + long + long,
      "f.cjs": says("f"),
    },
    "e f",
  ],
  [
    "below a chain of modules that a later import() leads to",
    {
      ...secondBegins,
      "first.mjs": `import "./chain1.mjs";`,
      "chain1.mjs": `import "./chain2.mjs";`,
      "chain2.mjs": `import "./chain3.mjs";`,
      "chain3.mjs": `import "./begins.cjs"; import "./e.cjs";`,
      "second.mjs": `import "./chain1.mjs"; import "./f.cjs";`,
      "e.cjs": says("e") + long + long,
      "f.cjs": says("f"),
    },
    "e f",
  ],
  [
    "that require() others",
    {
      "main.mjs": `import "./a.cjs"; import "./b.cjs";`,
      "a.cjs": `require("./b.cjs"); require("./module.mjs");` + says("a") + long,
      "b.cjs": says("b"),
      "module.mjs": `import "./b.cjs"; import "./c.cjs";`,
      "c.cjs": says("c"),
    },
    "b c a",
  ],
];

async function run(args: string[], files: Record<string, string>, env: Record<string, string> = {}, timeout?: number) {
  using dir = tempDir("commonjs-import-order", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
    env: { ...bunEnv, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", ...env },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
    timeout,
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim().split("\n").join(" "), stderr, exitCode };
}

test.concurrent.each(programs)("CommonJS files run in the order of their imports: %s", async (_, files, printed) => {
  expect(await run(["main.mjs"], files)).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
});

test.concurrent.each(programs)("transpiled on one thread: %s", async (_, files, printed) => {
  const env = { BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER: "1" };
  expect(await run(["main.mjs"], files, env)).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
});

test.concurrent.each(programs)("with a compile cache: %s", async (_, files, printed) => {
  using cache = tempDir("compile-cache", {});
  const env = { NODE_COMPILE_CACHE: String(cache) };
  expect(await run(["main.mjs"], files, env)).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
});

test.concurrent.each(programs)("in a Bun.ModuleGraph: %s", async (_, files, printed) => {
  const graph = `await new Bun.ModuleGraph().import("./main.mjs");`;
  expect(await run(["graph.mjs"], { ...files, "graph.mjs": graph })).toEqual({
    stdout: printed,
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent("in two graphs and the program that load the same files at the same time", async () => {
  const names = ["a", "b", "c", "d"];
  const files = Object.fromEntries(
    names.map(name => [`${name}.cjs`, `order.push("${name}");` + (name === "b" ? "" : long)]),
  );
  const load = `
    const first = [], second = [];
    globalThis.order = [];
    const graphs = [first, second].map(order => new Bun.ModuleGraph({ globals: { order } }));
    await Promise.all([graphs[0].import("./main.mjs"), graphs[1].import("./reverse.mjs"), import("./main.mjs")]);
    console.log(first.join(""), second.join(""), order.join(""));
  `;
  const importAll = (names: string[]) => names.map(name => `import "./${name}.cjs";`).join("\n");
  const modules = { "main.mjs": importAll(names), "reverse.mjs": importAll(names.toReversed()) };
  const result = await run(["load.mjs"], { ...files, ...modules, "load.mjs": load });
  expect(result).toEqual({ stdout: "abcd dcba abcd", stderr: "", exitCode: 0 });
});

test.concurrent("a Bun.ModuleGraph that is disposed while its files are asked for", async () => {
  const files = {
    "main.mjs": `import "./a.cjs"; import "./b.cjs";`,
    "a.cjs": says("a") + long,
    "b.cjs": says("b"),
    "load.mjs": `
      const graph = new Bun.ModuleGraph();
      graph.import("./main.mjs").catch(() => {});
      setImmediate(() => graph.dispose());
      await import("./main.mjs");
    `,
  };
  const { stdout, stderr, exitCode } = await run(["load.mjs"], files);
  expect({ stdout: stdout.endsWith("a b"), stderr, exitCode }).toEqual({ stdout: true, stderr: "", exitCode: 0 });
});

test.concurrent("what a Bun.ModuleGraph has imported isn't kept track of while others still load", async () => {
  const files = {
    "graphs.mjs": `
      import { trackedImportCount } from "bun:internal-for-testing";
      let left = 200, most = 0;
      const load = async () => {
        while (left-- > 0) {
          await new Bun.ModuleGraph().import("./main.mjs");
          most = Math.max(most, trackedImportCount());
        }
      };
      await Promise.all([load(), load(), load(), load()]);
      console.log(most < 100 ? "few" : most);
    `,
    "main.mjs": `import "./a.cjs"; import "./b.cjs";`,
    "a.cjs": `exports.value = 1;`,
    "b.cjs": `exports.value = 2;`,
  };
  expect(await run(["graphs.mjs"], files)).toEqual({ stdout: "few", stderr: "", exitCode: 0 });
});

test.concurrent("a Bun.ModuleGraph is disposed while its files wait for each other", async () => {
  const files = {
    "graphs.mjs": `
      for (let turns = 0; turns < 20; turns++) {
        const graph = new Bun.ModuleGraph();
        graph.import("./disposed.mjs").catch(() => {});
        for (let i = 0; i < turns; i++) await new Promise(resolve => setImmediate(resolve));
        graph.dispose();
      }
      await new Bun.ModuleGraph().import("./main.mjs");
    `,
    "disposed.mjs": `import "./slow.cjs"; import "./fast.cjs";`,
    "slow.cjs": `exports.value = 1;\n` + long,
    "fast.cjs": `exports.value = 1;`,
    "main.mjs": `import "./a.cjs"; import "./b.cjs";`,
    "a.cjs": says("a") + long,
    "b.cjs": says("b"),
  };
  expect(await run(["graphs.mjs"], files)).toEqual({ stdout: "a b", stderr: "", exitCode: 0 });
});

test.concurrent("a file of a Bun.ModuleGraph disposes it while others wait behind it", async () => {
  const files = {
    "graphs.mjs": `
      const graph = new Bun.ModuleGraph({ globals: { dispose: () => graph.dispose() } });
      graph.import("./disposed.mjs").catch(() => {});
      await import("./main.mjs");
    `,
    "disposed.mjs": `import "./disposes.cjs"; import "./slow.cjs"; import "./behind.cjs";`,
    "disposes.cjs": says("disposes") + `dispose(); globalThis.begins = true;`,
    "slow.cjs": says("slow") + long + long,
    "behind.cjs": says("behind"),
    "main.mjs": `while (!globalThis.begins) await new Promise(setImmediate); await import("./after.mjs");`,
    "after.mjs": `import "./a.cjs"; import "./b.cjs";`,
    "a.cjs": says("a") + long,
    "b.cjs": says("b"),
  };
  expect(await run(["graphs.mjs"], files)).toEqual({ stdout: "disposes a b", stderr: "", exitCode: 0 });
});

test.concurrent(
  "a file that two Bun.ModuleGraphs and the program load waits for what stands before it there",
  async () => {
    const files = {
      "graphs.mjs": `
      globalThis.order = [];
      const orders = [[], []];
      const [fast, slow] = orders.map(order => new Bun.ModuleGraph({ globals: { order } }));
      await Promise.all([slow.import("./slow.mjs"), fast.import("./fast.mjs"), import("./fast.mjs")]);
      console.log([order, ...orders].map(it => it.join("+")).join(" "));
    `,
      "fast.mjs": `import "./shared.cjs";`,
      "slow.mjs": `import "./slow.cjs"; import "./shared.cjs";`,
      "slow.cjs": `exports.value = order.push("slow");\n` + long + long,
      "shared.cjs": `exports.value = order.push("shared");`,
    };
    const result = await run(["graphs.mjs"], files);
    expect(result).toEqual({ stdout: "shared shared slow+shared", stderr: "", exitCode: 0 });
  },
);

test.concurrent.each(["cjs", "mjs", "[cm]js"])("a plugin loads the files: %s", async extension => {
  const files = {
    "plugin.js": `
      const { readFileSync } = require("fs");
      Bun.plugin({
        name: "reads",
        setup(build) {
          build.onLoad({ filter: /\\.${extension}$/ }, ({ path }) => ({ contents: readFileSync(path, "utf8"), loader: "js" }));
        },
      });
    `,
    "main.mjs": `import "./module.mjs"; import "./c.cjs"; import "./other.mjs"; import "./e.cjs";`,
    "module.mjs": `import "./a.cjs"; import "./b.cjs";`,
    "other.mjs": `import "./b.cjs"; import "./d.cjs";`,
    "a.cjs": says("a") + long,
    "b.cjs": says("b"),
    "c.cjs": says("c"),
    "d.cjs": says("d"),
    "e.cjs": says("e"),
  };
  const result = await run(["--preload", "./plugin.js", "main.mjs"], files);
  expect(result).toEqual({ stdout: "a b c d e", stderr: "", exitCode: 0 });
});

test.concurrent.each(programsThatTakeBOut)("a plugin loads a file %s", async (_, files, printed) => {
  const plugin = `
    const { readFileSync } = require("fs");
    Bun.plugin({
      name: "reads",
      setup(build) {
        build.onLoad({ filter: /\\.cjs$/ }, ({ path }) => ({ contents: readFileSync(path, "utf8"), loader: "js" }));
      },
    });
  `;
  const result = await run(["--preload", "./plugin.js", "main.mjs"], { ...files, "plugin.js": plugin });
  expect(result).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
});

test.concurrent("a plugin imports a module while a file is asked for", async () => {
  const files = {
    "plugin.js": `
      Bun.plugin({
        name: "imports",
        setup(build) {
          build.onLoad({ filter: /a\\.cjs$/ }, () => void import("./other.mjs"));
        },
      });
    `,
    "main.mjs": `import "./a.cjs"; import "./b.cjs";`,
    "other.mjs": `export {};`,
    "a.cjs": says("a") + long,
    "b.cjs": says("b"),
  };
  const result = await run(["--preload", "./plugin.js", "main.mjs"], files);
  expect(result).toEqual({ stdout: "a b", stderr: "", exitCode: 0 });
});

// The loader has the text of `*.now.*` at once, and the other files are transpiled on a thread.
const importsAgain = {
  "plugin.js": `
    const { readFileSync } = require("fs");
    Bun.plugin({
      name: "reads",
      setup(build) {
        build.onLoad({ filter: /\\.now\\.[cm]js$/ }, ({ path }) => ({ contents: readFileSync(path, "utf8"), loader: "js" }));
      },
    });
  `,
  "graphs.mjs": `
    const load = async () => {
      const order = [], end = Promise.withResolvers();
      await new Bun.ModuleGraph({ globals: { order, end: end.resolve } }).import("./main.mjs");
      await end.promise;
      return order.join(" ");
    };
    for (let count = 1; count <= 3; count++) console.log(...await Promise.all(Array.from({ length: count }, load)));
  `,
  "main.mjs": `import "./module.now.mjs"; import "./b.now.cjs"; order.push("main");`,
  "module.now.mjs": `export {};`,
  "transpiled.mjs": `export {};`,
  "other.mjs": `export {};`,
  "again.now.mjs": `import "./transpiled.mjs"; import "./c.now.cjs";`,
  "c.now.cjs": `order.push("c");`,
};
const again = `import("./again.now.mjs").then(end);`;
test.concurrent.each([
  ["its last CommonJS file", { "b.now.cjs": `order.push("b"); ${again}` }, "b main c"],
  [
    "the module that imports it",
    { "b.now.cjs": `order.push("b");`, "main.mjs": `${importsAgain["main.mjs"]} import("./other.mjs"); ${again}` },
    "b main c",
  ],
  [
    "two files, one after the other",
    {
      "b.now.cjs": `order.push("b"); import("./again.now.mjs");`,
      "c.now.cjs": `order.push("c"); import("./once-more.now.mjs").then(end);`,
      "once-more.now.mjs": `import "./other.mjs"; import "./d.now.cjs";`,
      "d.now.cjs": `order.push("d");`,
    },
    "b main c d",
  ],
])("a Bun.ModuleGraph has loaded everything, and %s imports more", async (_, files, order) => {
  const args = ["--preload", "./plugin.js", "graphs.mjs"];
  // Bun.spawn() ends a process that never gets on with it.
  expect(await run(args, { ...importsAgain, ...files }, {}, 30_000)).toEqual({
    stdout: Array(6).fill(order).join(" "),
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent.each(["--isolate", "--isolate=modules"])("the test files of a run with %s", async isolate => {
  const testFile = `import "./main.mjs"; import { test } from "bun:test"; test("runs", () => {});`;
  const files = {
    "1.test.mjs": testFile,
    "2.test.mjs": testFile,
    "main.mjs": `import "./module.mjs"; import "./b.cjs";`,
    "module.mjs": `import "./a.cjs";`,
    "a.cjs": says("a"),
    "b.cjs": says("b"),
  };
  const { stdout, exitCode } = await run(["test", isolate], files);
  expect({ printed: stdout.replace(/^bun test \S+ \S+ /, "").split(/\s+/), exitCode }).toEqual({
    printed: ["a", "b", "a", "b"],
    exitCode: 0,
  });
});

// require() of an ES module has the text of every file before the first one runs.
const programsWithThrow: [title: string, a: string, printed: string][] = [
  ["isn't run again", ``, "a b1 undefined"],
  [
    "isn't run again if its entry is deleted as well",
    `delete require.cache[require.resolve("./b.cjs")];`,
    "a b1 undefined",
  ],
  ["isn't run again if another entry takes its place", replacesB, "a b1 undefined"],
  ["is the one that a later require() has run", `require("./b.cjs");`, "a b1 b2 b"],
];
const filesWithThrow = (a: string) => ({
  "main.cjs": `require("./main.mjs");`,
  "main.mjs": `import "./a.cjs"; import * as b from "./b.cjs"; console.log(b.value);`,
  "a.cjs": says("a") + `globalThis.times = 0; try { require("./b.cjs"); } catch {} ${a}`,
  "b.cjs": `console.log("b" + ++globalThis.times); if (globalThis.times === 1) throw new Error(); exports.value = "b";`,
});

test.concurrent.each(programsWithThrow)(
  "an imported file that threw in a require() before %s",
  async (_, a, printed) => {
    expect(await run(["main.cjs"], filesWithThrow(a))).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
  },
);

test.concurrent.each(programsWithThrow)(
  "in a Bun.ModuleGraph, an imported file that threw in a require() before %s",
  async (_, a, printed) => {
    const files = { ...filesWithThrow(a), "graph.mjs": `await new Bun.ModuleGraph().import("./main.cjs");` };
    expect(await run(["graph.mjs"], files)).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
  },
);

describe.concurrent.each(["--isolate", "--isolate=modules", "--parallel=1"])("%s", flag => {
  test.each(programsThatTakeBOut)("every test file gets a file %s", async (_, files, printed) => {
    const testFile = `import "./main.mjs"; import { test } from "bun:test"; test("runs", () => {});`;
    const tests = { "1.test.mjs": testFile, "2.test.mjs": testFile };
    const { stdout, stderr, exitCode } = await run(["test", flag], { ...files, ...tests });
    const words = (text: string) => text.split(/\s+/).filter(word => /^(a|b|bb|other)$/.test(word));
    expect({ printed: words(`${stdout}\n${stderr}`), exitCode }).toEqual({
      printed: words(`${printed} ${printed}`),
      exitCode: 0,
    });
  });

  test.each(programsWithThrow)(
    "in every test file, an imported file that threw in a require() before %s",
    async (_, a, printed) => {
      const testFile = `import { test } from "bun:test"; test("runs", () => require("./main.cjs"));`;
      const tests = { "1.test.js": testFile, "2.test.js": testFile };
      const { stdout, stderr, exitCode } = await run(["test", flag], { ...filesWithThrow(a), ...tests });
      const words = `${stdout}\n${stderr}`.split(/\s+/).filter(word => /^(a|b\d?|undefined)$/.test(word));
      expect({ printed: words.join(" "), exitCode }).toEqual({ printed: `${printed} ${printed}`, exitCode: 0 });
    },
  );
});
