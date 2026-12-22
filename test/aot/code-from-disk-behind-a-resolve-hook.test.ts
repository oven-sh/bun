// Next.js and others replace Module._resolveFilename and call the original. A file that is loaded from disk then still gets what it requires from disk.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { rmSync } from "node:fs";
import { join } from "node:path";
import "./hardened";
import { without } from "./harness/capabilities";
import { run } from "./harness/run";
import { test } from "./supported";

const passesThrough = `const Module = require("node:module"), original = Module._resolveFilename;
Module._resolveFilename = function (...all) { return original.apply(this, all); };
`;
const answersItself = `const Module = require("node:module"), original = Module._resolveFilename;
const own = new Map([["counter", require.resolve("counter")]]);
Module._resolveFilename = function (name, ...rest) { return original.call(this, own.get(name) ?? name, ...rest); };
`;

const files = (hook: string) => ({
  "node_modules/counter/package.json": `{ "name": "counter", "main": "index.cjs" }`,
  "node_modules/counter/index.cjs": `let count = 0; exports.next = () => ++count;\n`,
  "page.cjs": `module.exports = require("counter").next();\n`,
  "main.cjs": `${hook}const path = require("node:path"), counter = require("counter");
counter.next();
try {
  console.log("page", require(path.join(process.argv[2], "page.cjs")), "program", counter.next());
} catch (error) {
  console.log(error.message);
}
`,
});

async function build(directory: string, ...flags: string[]) {
  const command = [bunExe(), "build", "--compile", ...flags, "main.cjs", "--outfile", "program"];
  expect((await run(command, directory, bunEnv)).exitCode).toBe(0);
}
const start = (directory: string) => run([join(directory, "program"), directory], directory, bunEnv);

const forms = [
  [],
  ["--aot", "--aot-allow-code-from-disk"],
  ["--aot", "--aot-allow-code-from-disk", "--sourcemap=external"],
];

test.skipIf(!without("hardened build")).each([
  ["passes everything through", passesThrough],
  ["answers with require.resolve()", answersItself],
])("a hook that %s leaves a file from disk its own copy of a package", async (_, hook) => {
  using directory = tempDir("aot-resolve-hook", files(hook));
  for (const flags of forms) {
    await build(String(directory), ...flags);
    expect(await start(String(directory))).toEqual({ stdout: "page 1 program 2\n", stderr: "", exitCode: 0 });
  }
});

test.skipIf(!without("hardened build"))("a file that is only in the executable is still refused", async () => {
  using directory = tempDir("aot-resolve-hook-only-inside", files(answersItself));
  await build(String(directory), "--aot", "--aot-allow-code-from-disk");
  rmSync(join(String(directory), "node_modules"), { recursive: true });
  const { stdout } = await start(String(directory));
  expect(stdout).toContain("code that is loaded from disk can't import files that were compiled into this executable");
});
