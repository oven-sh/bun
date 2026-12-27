import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

test.each([
  ["--minify-syntax", '["","","",""]'],
  ["--minify-syntax --keep-names", '["held","held","Model","first"]'],
])("a function or a class that is only returned has the same name with and without --aot: %s", async (flags, names) => {
  using dir = tempDir("aot-names-of-what-is-returned", {
    "main.mjs": `
function arrow() { const held = () => {}; return held; }
function expression() { let held = function () {}; return held; }
function made() { const Model = class {}; return Model; }
function handedOn() { const first = () => {}; const second = first; return second; }
console.log(JSON.stringify([arrow().name, expression().name, made().name, handedOn().name]));
`,
  });
  for (const aot of [[], ["--aot"]]) {
    const out = join(String(dir), "out" + (isWindows ? ".exe" : ""));
    const built = await run(
      [bunExe(), "build", "--compile", ...aot, ...flags.split(" "), "main.mjs", "--outfile", out],
      String(dir),
      bunEnv,
    );
    expect(built.exitCode, built.stderr).toBe(0);
    expect((await run([out], String(dir), bunEnv)).stdout.trim()).toBe(names);
  }
});
