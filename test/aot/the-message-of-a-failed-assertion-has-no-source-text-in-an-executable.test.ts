import { expect } from "bun:test";
import { bunExe, tempDir } from "harness";
import { join } from "node:path";
import { test } from "./harness/default-timeout";
import { run } from "./harness/run";

test("assert(false)", async () => {
  using dir = tempDir("assertion-message", {
    "main.cjs": `
        const assert = require("node:assert");
        try {
          assert(process.argv.length > 9);
        } catch (error) {
          console.log(JSON.stringify([error.message, error.generatedMessage]));
        }`,
  });
  const cwd = String(dir);
  const executable = join(cwd, "program");
  expect(await run([bunExe(), "main.cjs"], cwd)).toMatchObject({
    stdout: `["The expression evaluated to a falsy value:\\n\\n  assert(process.argv.length > 9)\\n",true]\n`,
    exitCode: 0,
  });
  const build = [bunExe(), "build", "--compile", "--aot", "main.cjs", "--outfile", executable];
  expect(await run(build, cwd)).toMatchObject({ exitCode: 0 });
  expect(await run([executable], cwd)).toMatchObject({ stdout: `["false == true",true]\n`, exitCode: 0 });
}, 240_000);
