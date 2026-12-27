import { describe, expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { unsupported } from "./harness/commands";
import { test } from "./harness/default-timeout";
import { run } from "./harness/run";

const forms: [what: string, text: string][] = [
  ["a property of an object", `const held = { it: require };\nconsole.log(held.it("./part.cjs").name);`],
  ["a property of the same name", `const held = { require };\nconsole.log(held.require("./part.cjs").name);`],
  [
    "a property of a parameter",
    `function f(held) { return held.require("./part.cjs").name; }\nconsole.log(f({ require }));`,
  ],
  ["a property that is stored", `const held = {};\nheld.it = require;\nconsole.log(held.it("./part.cjs").name);`],
  ["an export", `exports.it = require;\nconsole.log(exports.it("./part.cjs").name);`],
  ["a parameter", `function f(load) { return load("./part.cjs").name; }\nconsole.log(f(require));`],
];

const moreForms: [what: string, text: string][] = [
  ["module.require with its module bound", `console.log(module.require.bind(module)("./part.cjs").name);`],
  ["module.require under a name", `const load = module.require.bind(module);\nconsole.log(load("./part.cjs").name);`],
  ["module.require in a property", `const held = { it: module.require };\nconsole.log(held.it("./part.cjs").name);`],
  [
    "module.require taken off its module",
    `const { require: it } = module;\nconsole.log(it.call(module, "./part.cjs").name);`,
  ],
  ["the module", `function f(held) { return held.require("./part.cjs").name; }\nconsole.log(f(module));`],
  ["a bound path", `console.log(require.bind(null, "./part.cjs")().name);`],
  ["an array", `const held = [require];\nconsole.log(held[0]("./part.cjs").name);`],
  ["a function for a list", `console.log(["./part.cjs"].map(require)[0].name);`],
  ["a list under a name", `const list = ["./part.cjs"];\nconsole.log(list.map(module.require, module)[0].name);`],
  ["an array in a property", `const held = { all: [require] };\nconsole.log(held.all[0]("./part.cjs").name);`],
  ["an array that is handed on", `function f(list) { return list[0]("./part.cjs").name; }\nconsole.log(f([require]));`],
  [
    "a key that is computed",
    `const held = {}, key = "i" + process.argv.length;\nheld[key] = require;\nconsole.log(held[key]("./part.cjs").name);`,
  ],
  [
    "a key of an object under another name",
    `const held = {}, other = held, key = "i" + process.argv.length;\nother[key] = require;\nconsole.log(held[key]("./part.cjs").name);`,
  ],
  ["Reflect.apply", `console.log(Reflect.apply(require, null, ["./part.cjs"]).name);`],
  ["a pattern", `const { it } = { it: require };\nconsole.log(it("./part.cjs").name);`],
  [
    "what a constructor gets",
    `class A {\n  constructor(it) { this.it = it; }\n  go() { return this.it("./part.cjs").name; }\n}\nconsole.log(new A(require).go());`,
  ],
];

const formsOfModules: [what: string, text: string][] = [
  ["a property", `const held = { it: createRequire(import.meta.url) };\nconsole.log(held.it("./part.cjs").name);`],
  [
    "a property of the same name",
    `const require = createRequire(import.meta.url);\nconst held = { require };\nconsole.log(held.require("./part.cjs").name);`,
  ],
  ["an array", `const held = [createRequire(import.meta.url)];\nconsole.log(held[0]("./part.cjs").name);`],
  [
    "a field",
    `class A {\n  it = createRequire(import.meta.url);\n  go() { return this.it("./part.cjs").name; }\n}\nconsole.log(new A().go());`,
  ],
  [
    "a private field",
    `class A {\n  #it = createRequire(import.meta.url);\n  go() { return this.#it("./part.cjs").name; }\n}\nconsole.log(new A().go());`,
  ],
  ["a static field", `class A { static it = createRequire(import.meta.url); }\nconsole.log(A.it("./part.cjs").name);`],
  ["a function for a list", `console.log(["./part.cjs"].map(createRequire(import.meta.url))[0].name);`],
  ["a parameter", `const f = load => load("./part.cjs").name;\nconsole.log(f(createRequire(import.meta.url)));`],
  [
    "a bound function",
    `const load = createRequire(import.meta.url).bind(null);\nconsole.log(load("./part.cjs").name);`,
  ],
  ["import.meta.require", `const held = { it: import.meta.require };\nconsole.log(held.it("./part.cjs").name);`],
];

const parts: [what: string, text: string][] = [
  ["writes a name", `exports.name = "part";`],
  ["mentions the global object", `globalThis.seen = 1;\nexports.name = "part";`],
  ["reads the environment", `exports.home = process.env.HOME;\nexports.name = "part";`],
  ["holds a handler", `try {\n  null.x;\n} catch {\n  exports.name = "part";\n}`],
  ["has an async function", `exports.later = async () => 1;\nexports.name = "part";`],
  ["loads a built-in module", `exports.path = require("node:path");\nexports.name = "part";`],
  ["loads a file by an unknown name", `exports.load = name => require(name);\nexports.name = "part";`],
];

(unsupported ? describe.skip : describe)("an executable holds a file that a held require loads", () => {
  const cases = [
    ...[...forms, ...moreForms].map(([what, text]) => [what, text, parts[0][1]]),
    ...formsOfModules.map(([what, text]) => [
      `createRequire(): ${what}`,
      `import { createRequire } from "node:module";\n${text}`,
      parts[0][1],
      "main.mjs",
    ]),
    ...parts.slice(1).map(([what, part]) => [`a file that ${what}`, forms[0][1], part]),
  ];
  for (const [what, text, part, main = "main.cjs"] of cases) {
    test.concurrent(what, async () => {
      using dir = tempDir("aot-held-require", {
        [main]: `${text}\n`,
        "part.cjs": `${part}\n`,
      });
      using elsewhere = tempDir("aot-held-require-elsewhere", {});
      const executable = join(String(elsewhere), isWindows ? "x.exe" : "x");
      const built = await run(
        [bunExe(), "build", "--compile", "--aot", main, "--outfile", executable],
        String(dir),
        bunEnv,
      );
      expect(built.exitCode).toBe(0);
      const ran = await run([executable], String(elsewhere), bunEnv);
      expect(ran.stderr).toBe("");
      expect(ran.stdout).toBe("part\n");
      expect(ran.exitCode).toBe(0);
    });
  }

  test.concurrent("and none that an element of another list is called with", async () => {
    using dir = tempDir("aot-held-require", {
      "main.cjs": `const loaders = [require];
const handlers = [path => path];
loaders[0]("./part.cjs");
handlers[0]("./data.cjs");
const find = name => {
  try {
    return require(name).name;
  } catch {
    return "not held";
  }
};
console.log(process.argv.slice(2).map(find).join());
`,
      "part.cjs": `exports.name = "part";\n`,
      "data.cjs": `exports.name = "data";\n`,
    });
    using elsewhere = tempDir("aot-held-require-elsewhere", {});
    const executable = join(String(elsewhere), isWindows ? "x.exe" : "x");
    const built = await run(
      [bunExe(), "build", "--compile", "--aot", "main.cjs", "--outfile", executable],
      String(dir),
      bunEnv,
    );
    expect(built.exitCode).toBe(0);
    const ran = await run([executable, "./part.cjs", "./data.cjs"], String(elsewhere), bunEnv);
    expect(ran.stderr).toBe("");
    expect(ran.stdout).toBe("part,not held\n");
    expect(ran.exitCode).toBe(0);
  });
});
