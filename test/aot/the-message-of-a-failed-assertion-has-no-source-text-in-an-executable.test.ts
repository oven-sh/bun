import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { test } from "./harness/default-timeout";

async function run(cmd: string[], cwd: string) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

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
