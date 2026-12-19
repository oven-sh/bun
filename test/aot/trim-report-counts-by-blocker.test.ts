// How many features --trim keeps for a small program that has exactly one reason to keep more than hello world.
// A count that rises means that --trim removes less from every program of that kind: find out why before changing the number.
// A new feature of Bun's changes some counts by one. `bun check` decides like a build and needs no Bun that can be trimmed.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { model } from "../bundler/compile-trim-features";
import { run } from "./harness/run";
import { describe, test } from "./supported";

async function report(name: string, text: string) {
  using dir = tempDir("aot-trim-report-counts", { [name]: text });
  const command = [bunExe(), "check", "--aot", "--no-pretty", "--trim", "--explain=trim", name];
  const { stderr } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const prefix = "aot: trim: ";
  const lines = stderr
    .split("\n")
    .filter(line => line.startsWith(prefix))
    // Only a Bun that can be trimmed knows which features read the certificates. Another reports them as kept.
    .filter(line => !line.includes("(bundled-root-certs)"))
    .map(line => line.slice(prefix.length));
  const blockers = lines.flatMap(line => /^blocked by ([a-z-]+):/.exec(line)?.[1] ?? []);
  return {
    kept: lines.filter(line => line.startsWith("kept ")).length,
    removed: lines.filter(line => line.startsWith("removed ")).length,
    blockers: [...new Set(blockers)].sort().join(" "),
  };
}

const fromOutside = `process.argv[2]`;
const helloWorld = `console.log("hi");`;
const everyBlocker = "dynamic-import eval native-code runtime-code shared-library";

// What code that nobody sees at build time can use of the language without naming it. A new feature there is kept for all such code.
const named = model.trimFeatures.filter(({ name }) => ["intl", "temporal", "webassembly", "inspector"].includes(name));
const onlyWhenNamed = new Set(named.flatMap(({ features }) => features));
const featuresOfLanguage = model.features.filter(
  ({ name, isEngine, enteredFrom }) => isEngine && enteredFrom === "program" && !onlyWhenNamed.has(name),
).length;

type Count = number | { language: "all"; besides: number } | { allBut: number };
const languageAnd = (besides: number): Count => ({ language: "all", besides });
const allBut = (count: number): Count => ({ allBut: count });

function inNumbers(count: Count, whole: number): number {
  if (typeof count === "number") return count;
  return "allBut" in count ? whole - count.allBut : featuresOfLanguage + count.besides;
}

type Row = readonly [title: string, name: string, text: string, kept: Count, blockers: string];

function eachRow(rows: Row[]) {
  const whole = report("main.mjs", helloWorld).then(({ kept, removed }) => kept + removed);
  test.each(rows)("%s", async (_, name, text, count, blockers) => {
    const said = await report(name, text);
    const kept = inNumbers(count, await whole);
    expect({ kept: said.kept, blockers: said.blockers }).toEqual({ kept, blockers });
    expect(said.kept + said.removed).toBe(await whole);
  });
}

// An executable refuses to import or require a script or an addon from outside, so a path nobody knows lets no code in that could call eval() or process.dlopen().
describe.concurrent("one reason to keep more", () => {
  eachRow([
    ["hello world", "main.mjs", helloWorld, 5, ""],
    ["eval", "main.mjs", `console.log(eval(${fromOutside}));`, languageAnd(44), "dynamic-import eval"],
    [
      "new Function",
      "main.mjs",
      `console.log(new Function(${fromOutside})());`,
      languageAnd(43),
      "dynamic-import eval",
    ],
    [
      "import() of a computed path",
      "main.mjs",
      `console.log(typeof (await import(${fromOutside})));`,
      languageAnd(103),
      "dynamic-import",
    ],
    [
      "require() of a computed path",
      "main.cjs",
      `console.log(typeof require(${fromOutside}));`,
      languageAnd(113),
      "dynamic-import",
    ],
    [
      "createRequire and a constant path",
      "main.mjs",
      `import { createRequire } from "node:module";\nconsole.log(typeof createRequire(import.meta.url)("node:path").join);`,
      23,
      "",
    ],
    [
      "node:vm",
      "main.mjs",
      `import vm from "node:vm";\nconsole.log(vm.runInNewContext(${fromOutside}));`,
      languageAnd(105),
      "dynamic-import runtime-code",
    ],
    [
      "Bun.plugin",
      "main.mjs",
      `Bun.plugin({ name: "made up", setup() {} });`,
      allBut(57),
      "dynamic-import eval runtime-code shared-library",
    ],
    ["process.dlopen", "main.mjs", `process.dlopen({ exports: {} }, ${fromOutside});`, languageAnd(101), "native-code"],
  ]);
});

// What dlopen, linkSymbols and CFunction of bun:ffi load is handed no napi_env and no napi_value. Of the language it keeps regular expressions and Date alone,
// which end the process where native code comes to them removed. The other features are what the code of the loader in bun:ffi calls.
// cc takes napi_env and napi_value, and keeps what a native addon keeps.
// Each program names Date: it is kept for the library anyway, and the rows then tell the one feature more apart from the import.
describe.concurrent("a library that bun:ffi loads keeps less than a native addon", () => {
  const loaded = (call: string) =>
    `import { CFunction, cc, dlopen, linkSymbols, suffix } from "bun:ffi";\nconsole.log(new Date(0).getTime(), ${call});`;
  eachRow([
    ["an import that loads nothing", "main.mjs", loaded(`suffix`), 25, ""],
    ["dlopen", "main.mjs", loaded(`dlopen("made-up", {})`), 30, "shared-library"],
    ["linkSymbols", "main.mjs", loaded(`linkSymbols({})`), 30, "shared-library"],
    ["CFunction", "main.mjs", loaded(`CFunction({ ptr: 0 })`), 30, "shared-library"],
    ["cc", "main.mjs", loaded(`cc({ source: "made-up.c", symbols: {} })`), languageAnd(102), "native-code"],
  ]);
});

// No symbol names a member that hangs under a string, so such a key opens nothing.
describe.concurrent("a key that is proven to be one symbol keeps what a name of the program's own keeps", () => {
  const key = `Symbol.for("made.up")`;
  eachRow([
    ["a name of the program's own is read off the global object", "main.mjs", `console.log(globalThis.madeUp);`, 6, ""],
    ["a registered symbol is read", "main.mjs", `console.log(globalThis[${key}]);`, 10, ""],
    ["a registered symbol is stored under", "main.mjs", `globalThis[${key}] = 1;`, 5, ""],
    ["a registered symbol is defined", "main.mjs", `Object.defineProperty(globalThis, ${key}, { value: 1 });`, 10, ""],
    [
      "a symbol that the module makes once",
      "main.mjs",
      `const key = Symbol("made up");\nglobalThis[key] = 1;\nconsole.log(globalThis[key]);`,
      10,
      "",
    ],
    [
      "the key is a constant that a function reads",
      "main.mjs",
      `const key = ${key};\nfunction read() {\n  return globalThis[key];\n}\nconsole.log(read());`,
      10,
      "",
    ],
  ]);
});

// Link carries what a closure captures like the fields of a literal, and says where it goes out of sight.
describe.concurrent("an alias of the global object that a closure captures", () => {
  const outer = (body: string) => `function outer() {\n  const g = globalThis;\n  return ${body};\n}\n`;
  eachRow([
    ["is read under a name", "main.mjs", outer("() => typeof g.Array") + `console.log(outer()());`, 5, ""],
    [
      "is read under a name of the program's own",
      "main.mjs",
      outer("() => g.madeUp") + `console.log(outer()());`,
      6,
      "",
    ],
    [
      "is read under a registered symbol",
      "main.mjs",
      outer(`() => g[Symbol.for("made.up")]`) + `console.log(outer()());`,
      10,
      "",
    ],
    [
      "is read under a name in a class",
      "main.mjs",
      outer("class {\n    kind = typeof g.Array;\n  }") + `console.log(new (outer())().kind);`,
      6,
      "",
    ],
    [
      "is read under a string from outside",
      "main.mjs",
      outer("key => typeof g[key]") + `console.log(outer()(${fromOutside}));`,
      languageAnd(122),
      "dynamic-import eval native-code shared-library",
    ],
  ]);
});

describe.concurrent("a key that may be a string keeps what the object leads to", () => {
  eachRow([
    ["a string from outside", "main.mjs", `console.log(typeof globalThis[${fromOutside}]);`, allBut(54), everyBlocker],
    [
      "a symbol or a string",
      "main.mjs",
      `const key = process.argv.length > 9 ? Symbol.for("made.up") : ${fromOutside};\nconsole.log(typeof globalThis[key]);`,
      allBut(54),
      everyBlocker,
    ],
    [
      "a variable that is assigned again",
      "main.mjs",
      `let key = Symbol.for("made.up");\nfunction change() {\n  key = ${fromOutside};\n}\nchange();\nconsole.log(typeof globalThis[key]);`,
      allBut(54),
      everyBlocker,
    ],
    [
      "a symbol made on every call",
      "main.mjs",
      `function mark() {\n  const key = Symbol("made up");\n  return globalThis[key];\n}\nconsole.log(mark());`,
      languageAnd(120),
      "dynamic-import eval native-code shared-library",
    ],
  ]);
});
