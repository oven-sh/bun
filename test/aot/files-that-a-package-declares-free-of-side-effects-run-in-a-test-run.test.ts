import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// `bun test` evaluates each file that is imported, whatever the package of the file says under "sideEffects". So does `bun test --aot`: files behind re-exports that nobody asks for run too, in the same order.
// Each folder below is a project with one test, which says which files have run.
const note = (file: string) => `(globalThis.ran ??= []).push("${file}");\n`;
const manifest = (name: string, sideEffects: string) =>
  `{ "name": "${name}", "version": "1.0.0", "type": "module", "main": "./index.js", "sideEffects": ${sideEffects} }`;
const library = (sideEffects: string, ownCode = note("index")) => ({
  "node_modules/lib/package.json": manifest("lib", sideEffects),
  "node_modules/lib/index.js": `${ownCode}export { a } from "./a.js";\nexport { b } from "./b.js";\nexport * from "./c.js";\n`,
  ...Object.fromEntries(
    ["a", "b", "c"].map(f => [`node_modules/lib/${f}.js`, `${note(f)}export const ${f} = "${f}";\n`]),
  ),
});
const testOf = (imports: string, value: string) => `import { test } from "bun:test";
${imports}
test("says what has run", async () => {
  const value = ${value};
  console.log("SEEN", value, globalThis.ran.join());
});
`;

const projects: Record<string, Record<string, string>> = {
  "one-name": { ...library("false"), "it.test.js": testOf(`import { b } from "lib";`, "b") },
  "namespace": { ...library("false"), "it.test.js": testOf(`import * as lib from "lib";`, "lib.b") },
  "only-hands-names-on": { ...library("false", ""), "it.test.js": testOf(`import { b } from "lib";`, "b") },
  "list-of-one-file": { ...library(`["./c.js"]`), "it.test.js": testOf(`import { b } from "lib";`, "b") },
  "list-of-styles": { ...library(`["*.css"]`), "it.test.js": testOf(`import { b } from "lib";`, "b") },
  "empty-list": { ...library("[]"), "it.test.js": testOf(`import { b } from "lib";`, "b") },
  "unused-name": {
    ...library("false"),
    "uses.js": `import { a } from "lib";\nexport const used = 1;\n`,
    "it.test.js": testOf(`import { used } from "./uses.js";`, "used"),
  },
  "behind-a-package-that-says-nothing": {
    ...library("false"),
    "node_modules/loud/package.json": `{ "name": "loud", "version": "1.0.0", "type": "module", "main": "./index.js" }`,
    "node_modules/loud/index.js": `import { c } from "lib";\n${note("loud")}export const loud = c;\n`,
    "it.test.js": testOf(`import { a } from "lib";\nimport { loud } from "loud";`, "a + loud"),
  },
  "preload": {
    ...library("false"),
    "bunfig.toml": `[test]\npreload = ["./preload.js"]\n`,
    "preload.js": `import "lib/a.js";\n${note("preload")}`,
    "it.test.js": testOf(`import { b } from "lib";`, "b"),
  },
  "manifest-of-the-project": {
    "package.json": `{ "name": "app", "type": "module", "sideEffects": false }`,
    "setup.js": note("setup"),
    "one.js": `${note("one")}export const one = 1;\n`,
    "two.js": `${note("two")}export const two = 2;\n`,
    "all.js": `export * from "./one.js";\nexport * from "./two.js";\n`,
    "it.test.js": testOf(`import "./setup.js";\nimport { one } from "./all.js";`, "one"),
  },
};

// Each of these packages has its text set by a file that nothing but an `import` leads to. Its function is called through the namespace.
const functionsToCall = {
  "declared": `export function call() {}`,
  "arrow": `export const call = () => {};`,
  "alias": `const inner = () => {};\nconst other = inner;\nexport const call = other;`,
  "conditional": `export const call = globalThis.other ? () => {} : () => {};`,
  "stored": `export let call;\ncall = () => {};`,
  "passed-through": `const same = f => f;\nexport const call = same(() => {});`,
  "destructured": `const make = () => ({ inner: () => {} });\nexport const { inner: call } = make();`,
  "with-properties": `export const call = Object.assign(() => {}, { key: 1 });`,
  "made-through-a-namespace": `import * as maker from "./make.js";\nexport const call = maker.make();`,
  "reads-this": `export function call() { return typeof this; }`,
};
const namesOfFunctions = Object.keys(functionsToCall);
projects["called-through-a-namespace"] = {
  ...Object.fromEntries(
    Object.entries(functionsToCall).flatMap(([name, code]) =>
      Object.entries({
        "package.json": manifest(name, "false"),
        "index.js": `import inner from "./classic.js";\nexport * from "./classic.js";\nexport default inner;\n`,
        "classic.js": `import * as all from "./all.js";\nexport { all };\nexport * from "./all.js";\nexport default all;\n`,
        "all.js": `${note(name)}import { setText } from "./text.js";\nexport * from "./call.js";\nexport * from "./text.js";\nsetText("set");\n`,
        "text.js": `let text = "not set";\nexport const setText = value => { text = value; };\nexport const readText = () => text;\n`,
        "make.js": `export const make = () => () => {};\n`,
        "call.js": `${code}\n`,
      }).map(([file, text]) => [`node_modules/${name}/${file}`, text]),
    ),
  ),
  "it.test.js": testOf(
    namesOfFunctions.map((name, i) => `import * as lib${i} from "${name}";`).join("\n"),
    `[${namesOfFunctions.map((name, i) => `(lib${i}.call(), "${name} " + lib${i}.readText())`).join(", ")}].join()`,
  ),
};

// Nobody asks for `d`, but its file is loaded, and the run fails as under `bun test`.
const failing: Record<string, Record<string, string>> = {
  "file-that-throws": {
    ...library("false"),
    "node_modules/lib/index.js": `export { b } from "./b.js";\nexport { d } from "./d.js";\n`,
    "node_modules/lib/d.js": `throw new Error("d has run");\nexport const d = 4;\n`,
    "it.test.js": testOf(`import { b } from "lib";`, "b"),
  },
  "file-that-is-missing": {
    ...library("false"),
    "node_modules/lib/index.js": `export { b } from "./b.js";\nexport { d } from "./d.js";\n`,
    "it.test.js": testOf(`import { b } from "lib";`, "b"),
  },
};

const runAll = async (name: string, files: Record<string, string>) => {
  using dir = tempDir(`aot-side-effects-${name}`, { "package.json": `{ "name": "app", "type": "module" }`, ...files });
  const say = async (...flags: string[]) => {
    const { stdout, stderr, exitCode } = await run([bunExe(), "test", ...flags, "./it.test.js"], String(dir), bunEnv);
    const seen = stdout.split("\n").filter(line => line.startsWith("SEEN"));
    return { seen, exitCode, ...(exitCode && { stderr }) };
  };
  return { plain: await say(), compiled: await say("--aot") };
};

test.each(Object.entries(projects))("%s", async (name, files) => {
  const { plain, compiled } = await runAll(name, files);
  expect(plain).toEqual({ seen: [expect.stringMatching(/^SEEN /)], exitCode: 0 });
  expect(compiled).toEqual(plain);
});

test.each(Object.entries(failing))("%s", async (name, files) => {
  const { plain, compiled } = await runAll(name, files);
  expect({ seen: plain.seen, exitCode: plain.exitCode }).toEqual({ seen: [], exitCode: 1 });
  expect({ seen: compiled.seen, exitCode: compiled.exitCode }).toEqual({ seen: [], exitCode: 1 });
});
