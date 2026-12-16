import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { cases } from "../js/bun/resolve/commonjs-by-module-require-cases";
import { compileCommand } from "./harness/flags";
import { run } from "./harness/run";
import { test } from "./supported";

test("a file whose only CommonJS syntax is module.require() is a CommonJS module", async () => {
  const bodies = Object.values(cases);
  const load = bodies.map((_, index) => `require("./a${index}.js");\n`).join("");
  using dir = tempDir("aot-module-require", {
    "package.json": "{}\n",
    "b.js": `exports.x = 7;\n`,
    ...Object.fromEntries(
      bodies.map(([body], index) => [`a${index}.js`, `(0, function () { console.log(typeof this); })();\n${body}\n`]),
    ),
    "main.cjs": load,
    "a.test.js": `const { test } = require("bun:test");\ntest("loads", () => {\n${load}});\n`,
  });
  const folder = String(dir);
  const executable = join(folder, isWindows ? "program.exe" : "program");
  const built = await run([bunExe(), ...compileCommand, "main.cjs", "--outfile", executable], folder, bunEnv);
  expect(built.exitCode).toBe(0);
  const ran = await Promise.all(
    [
      [bunExe(), "main.cjs"],
      [executable],
      [bunExe(), "test", "./a.test.js"],
      [bunExe(), "test", "--aot", "./a.test.js"],
    ].map(command => run(command, folder, bunEnv)),
  );
  // An ES module is strict code, where `this` of a plain call is undefined.
  const right = { stdout: bodies.flatMap(([, output]) => ["object", output]), exitCode: 0 };
  const found = ran.map(({ stdout, exitCode }) => ({
    stdout: stdout.split("\n").filter(line => line && !line.startsWith("bun test")),
    exitCode,
  }));
  expect(found).toEqual([right, right, right, right]);
});
