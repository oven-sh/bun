// A require() of a file of code by a constant path runs the file, unless its options write out a type. Where they may name one, the build says so
// with TS100177. It reads the type of a data file when it runs, so there the build says nothing. With names from callers, the files that it may load are in the executable under each type, code as source text. So is the file that an import() loads. The build says that too.
import { expect } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const cases: Record<string, { text: string; warns: boolean; holdsSource?: boolean; flags?: string[] }> = {
  "options in a variable": { text: `const options = { type: "text" };\nrequire("./part.cjs", options);`, warns: true },
  "a type in a property": {
    text: `const held = { kind: process.argv[2] };\nrequire("./part.cjs", { type: held.kind });`,
    warns: true,
  },
  "a type in a parameter": {
    text: `function load(type) {\n  return require("./part.cjs", { type });\n}\nload(process.argv[2]);`,
    warns: true,
  },
  "options with a spread": { text: `require("./part.cjs", { ...process.env });`, warns: true },
  "a type of a data file in a parameter": {
    text: `const load = type => require("./data/data.json", { type });\nload(process.argv[2]);`,
    warns: false,
  },
  "a type of a data file behind the receiver of call()": {
    text: `const options = { type: "text" };\nrequire.call(module, "./data/data.json", options);`,
    warns: true,
  },
  "a type that is written out": { text: `require("./part.cjs", { type: "text" });`, warns: false, holdsSource: true },
  "a type in a constant": { text: `const kind = "text";\nrequire("./part.cjs", { type: kind });`, warns: true },
  "options without a type": { text: `require("./part.cjs", {});`, warns: false },
  "a name behind the receiver of call()": { text: `require.call(null, "./part.cjs");`, warns: false },
  "no options": { text: `require("./part.cjs");`, warns: false },
  "a name from a caller": {
    text: `const load = (name, type) => require("./files/" + name, { type });\nload("code.cjs", process.argv[2]);`,
    warns: true,
    holdsSource: true,
  },
  "a whole name from a caller": {
    text: `const load = (name, type) => require(name, { type });\nload("./files/code.cjs", process.argv[2]);`,
    warns: true,
    holdsSource: true,
  },
  "a name from a caller with --obfuscate": {
    text: `const load = (name, type) => require("./files/" + name, { type });\nload("code.cjs", process.argv[2]);`,
    warns: false,
    flags: ["--obfuscate"],
  },
  "a name of a data file from a caller": {
    text: `const load = (name, type) => require("./data/" + name, { type });\nload("data.json", process.argv[2]);`,
    warns: false,
  },
  "a type of an import() in a parameter": {
    text: `const load = type => import("./part.cjs", { with: { type } });\nload(process.argv[2]);`,
    warns: true,
    holdsSource: true,
  },
  "options of an import() in a variable": {
    text: `const options = { with: { type: "text" } };\nimport("./part.cjs", options);`,
    warns: true,
    holdsSource: true,
  },
  "a name of an import() from a caller": {
    text: `const load = (name, type) => import("./files/" + name, { with: { type } });\nload("code.cjs", process.argv[2]);`,
    warns: true,
    holdsSource: true,
  },
  "a name of an import() that the build can't read": {
    text: `const load = (name, type) => import("./files/" + name, { with: { type } });\nload(process.argv[2], process.argv[3]);`,
    warns: false,
  },
  "an import() of a data file": {
    text: `const load = type => import("./data/data.json", { with: { type } });\nload(process.argv[2]);`,
    warns: false,
  },
  "an import() with --no-compile-function-source": {
    text: `const load = type => import("./part.cjs", { with: { type } });\nload(process.argv[2]);`,
    warns: false,
    flags: ["--no-compile-function-source"],
  },
  "an import() in a package": { text: `require("with-import").load(process.argv[2]);`, warns: true, holdsSource: true },
  "an import() with options without a type": { text: `import("./part.cjs", {});`, warns: false },
  "a type of an import() that is written out": {
    text: `import("./part.cjs", { with: { type: "text" } });`,
    warns: false,
    holdsSource: true,
  },
  "a name that the build can't read": {
    text: `const load = (name, type) => require("./files/" + name, { type });\nload(process.argv[2], process.argv[3]);`,
    warns: false,
  },
  "a name from a caller without options": {
    text: `const load = name => require("./files/" + name);\nload("code.cjs");`,
    warns: false,
  },
};

test.concurrent.each(Object.keys(cases))("%s", async name => {
  const { text, warns, holdsSource = false, flags = [] } = cases[name];
  using sources = tempDir("aot-a-type-in-options-of-a-require", {
    "part.cjs": "exports.a = 1; // words of a comment\n",
    "files/code.cjs": "exports.a = 1; // words of a comment\n",
    "files/data.json": "{}\n",
    "data/data.json": "{}\n",
    "node_modules/with-import/index.js": `exports.load = type => import("./part.cjs", { with: { type } });\n`,
    "node_modules/with-import/part.cjs": "exports.a = 1; // words of a comment\n",
    "main.cjs": `${text}\n`,
  });
  using outside = tempDir("aot-a-type-in-options-of-a-require-outside", {});
  const executable = join(String(outside), isWindows ? "program.exe" : "program");
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", ...flags, "main.cjs", "--outfile", executable],
    String(sources),
  );
  expect(built.exitCode).toBe(0);
  expect((built.stdout + built.stderr).includes("TS100177")).toBe(warns);
  // Only a comment has these words, so no compiled code does.
  expect(readFileSync(executable).includes("words of a comment")).toBe(holdsSource);
});
