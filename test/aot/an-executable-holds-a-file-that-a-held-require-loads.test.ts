import { expect } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { built } from "./harness/commands";
import { afterAll } from "./harness/default-timeout";
import { run } from "./harness/run";
import { beforeAll, describe, test } from "./supported";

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

// Each writes the name that it is given. The parts of all cases lie in one executable, and no two of them write the same name.
const parts: [what: string, text: (says: string) => string][] = [
  ["writes a name", says => `exports.name = "${says}";`],
  ["mentions the global object", says => `globalThis.seen = 1;\nexports.name = "${says}";`],
  ["reads the environment", says => `exports.home = process.env.HOME;\nexports.name = "${says}";`],
  ["holds a handler", says => `try {\n  null.x;\n} catch {\n  exports.name = "${says}";\n}`],
  ["has an async function", says => `exports.later = async () => 1;\nexports.name = "${says}";`],
  ["loads a built-in module", says => `exports.path = require("node:path");\nexports.name = "${says}";`],
  ["loads a file by an unknown name", says => `exports.load = name => require(name);\nexports.name = "${says}";`],
];

// A build is what costs: it writes an executable as large as Bun. So each case is a folder of one program, with its main file and
// the part beside it, and the entry point loads the main file of the folder that the command line names. The build looks for the
// requires that a file holds in that file alone, and for "./part.cjs" beside it. So no case brings the part of another.
const cases = [
  ...[...forms, ...moreForms].map(([what, text]) => ({ what, main: "main.cjs", text, part: parts[0][1] })),
  ...formsOfModules.map(([what, text]) => ({
    what: `createRequire(): ${what}`,
    main: "main.mjs",
    text: `import { createRequire } from "node:module";\n${text}`,
    part: parts[0][1],
  })),
  ...parts.slice(1).map(([what, part]) => ({ what: `a file that ${what}`, main: "main.cjs", text: forms[0][1], part })),
].map((it, index) => ({ ...it, folder: `c${index}`, says: `part of c${index}` }));

const loads = cases.map(
  ({ folder, main }) => `  ${folder}: () => ${main.endsWith(".mjs") ? "import" : "require"}("./${folder}/${main}"),\n`,
);
const program: Record<string, string> = {
  "entry.cjs": `const cases = {\n${loads.join("")}};\ncases[process.argv[2]]();\n`,
};
for (const { folder, main, text, part, says } of cases) {
  program[`${folder}/${main}`] = `${text}\n`;
  program[`${folder}/part.cjs`] = `${part(says)}\n`;
}

// A program of its own: the file that holds the require is its entry point, and it asks for files by names that only a run gives.
const programOfTwoLists = {
  "main.cjs": `const loaders = [require];
const handlers = [path => path];
loaders[0]("./part.cjs");
handlers[0]("./data.cjs");
const find = name => {
  try {
    return require(name).name;
  } catch (error) {
    return error.code;
  }
};
console.log(process.argv.slice(2).map(find).join());
`,
  "part.cjs": `exports.name = "part";\n`,
  "data.cjs": `exports.name = "data";\n`,
};

describe("an executable holds a file that a held require loads", () => {
  // What is there while the executables run: the program of the two lists, and the folder that the executables lie and run in.
  let kept: ReturnType<typeof tempDir> | undefined;
  const elsewhere = () => join(String(kept), "elsewhere");
  const executable = (name: string) => join(elsewhere(), isWindows ? `${name}.exe` : name);
  let buildOfTwoLists: Awaited<ReturnType<typeof run>> | undefined;

  beforeAll(async () => {
    kept = tempDir("aot-held-require-elsewhere", { "two-lists": programOfTwoLists, elsewhere: {} });
    // The program of the cases is gone when its executable runs: what a case loads then, the executable holds.
    using dir = tempDir("aot-held-require", program);
    const build = (cwd: string, entry: string, name: string) =>
      run([bunExe(), "build", "--compile", "--aot", entry, "--outfile", executable(name)], cwd);
    const builds = await Promise.all([
      build(String(dir), "entry.cjs", "cases"),
      build(join(String(kept), "two-lists"), "main.cjs", "two-lists"),
    ]);
    for (const made of builds) built(made);
    buildOfTwoLists = builds[1];
  });
  afterAll(() => kept?.[Symbol.dispose]());

  test.concurrent.each(cases.map(({ what, folder, says }) => [what, folder, says]))("%s", async (_, folder, says) => {
    expect(await run([executable("cases"), folder], elsewhere())).toEqual({
      stdout: `${says}\n`,
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("and none that an element of another list is called with", async () => {
    // The build took in main.cjs and part.cjs.
    expect(buildOfTwoLists?.stdout).toMatch(/ bundle +2 modules/);
    expect(await run([executable("two-lists"), "./part.cjs", "./data.cjs"], elsewhere())).toEqual({
      stdout: "part,MODULE_NOT_FOUND\n",
      stderr: "",
      exitCode: 0,
    });
  });
});
