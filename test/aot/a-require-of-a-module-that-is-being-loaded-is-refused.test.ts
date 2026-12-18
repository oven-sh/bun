// A compiled program refuses a require() of an ECMAScript module that is still being loaded, as `bun run` does, whichever function makes the call.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

// main.mjs imports first.cjs, which require()s back.mjs. That one imports main.mjs and second.cjs, which require()s main.mjs.
test.concurrent.each([
  ["require()", (name: string) => `require("${name}")`],
  ["module.require()", (name: string) => `module.require("${name}")`],
  ["createRequire()", (name: string) => `require("node:module").createRequire(__filename)("${name}")`],
  ["require.main.require()", (name: string) => `(require.main ?? module).require("${name}")`],
  ["new Function()", (name: string) => `new Function("require", "name", "return require(name)")(require, "${name}")`],
])("%s", async (_, call) => {
  const requires = (file: string, name: string) => `
    console.log("${file} starts");
    try {
      console.log("${file} gets", ${call(name)}.name);
    } catch (error) {
      console.log("${file} catches", error.code);
    }
    console.log("${file} ends");
  `;
  using dir = tempDir("aot-require-of-module-being-loaded", {
    // The compiler finds the files that only a computed name leads to by the import() calls that never run.
    "main.mjs": `
      import "./first.cjs";
      export const name = "main";
      console.log(name);
      if (process.env.NEVER) for (const load of [() => import("./back.mjs"), () => import("./second.cjs")]) load();
    `,
    "back.mjs": `import "./main.mjs"; import "./second.cjs"; export const name = "back"; console.log(name);`,
    "first.cjs": requires("first", "./back.mjs"),
    "second.cjs": requires("second", "./main.mjs"),
  });
  const cwd = String(dir);
  const executable = join(cwd, isWindows ? "main.exe" : "main");
  const built = await run([bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile", executable], cwd, bunEnv);
  expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
  for (const command of [[bunExe(), "main.mjs"], [executable]]) {
    const { stdout, exitCode } = await run(command, cwd, bunEnv);
    expect({ lines: stdout.trim().split("\n"), exitCode }).toEqual({
      lines: [
        "first starts",
        "second starts",
        "second catches ERR_REQUIRE_ASYNC_MODULE",
        "second ends",
        "main",
        "back",
        "first gets back",
        "first ends",
      ],
      exitCode: 0,
    });
  }
});
