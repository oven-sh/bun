// `wrap(require)("name")` loads "name", as `lazy-cache` does. The build leaves such files out, and the warning points at the call.
import { expect } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

test("the build warns about files that it leaves out because only a wrapped require() names them", async () => {
  using dir = tempDir("aot-wrapped-require", {
    "main.cjs": `const load = require("./wrap.cjs")(require);\nconst say = require("./wrap.cjs")(require);\nconsole.log(load("./part.cjs"));\nload("./evaluates.cjs");\nsay("no file of that name");\n`,
    "wrap.cjs": `module.exports = load => name => load(name);\n`,
    "part.cjs": `module.exports = "part";\n`,
    "evaluates.cjs": `module.exports = text => eval(text);\n`,
  });
  const outfile = join(String(dir), isWindows ? "program.exe" : "program");
  const command = [bunExe(), "build", "--compile", "--aot", "main.cjs", "--outfile", outfile];
  const { stderr, exitCode } = await run(command, String(dir));
  const left = [...stderr.matchAll(/TS100089: The executable doesn't embed (\S+),.*\s+at .*main\.cjs:(\d+):/g)];
  expect(left.map(it => [it[1], it[2]])).toEqual([
    ["./part.cjs", "3"],
    ["./evaluates.cjs", "4"],
  ]);
  expect(exitCode).toBe(0);
}, 120_000);
