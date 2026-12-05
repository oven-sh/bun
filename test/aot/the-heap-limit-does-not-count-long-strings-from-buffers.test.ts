import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { test } from "./harness/default-timeout";

async function run(cmd: string[], cwd: string) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

test("while they live", async () => {
  using dir = tempDir("heap-limit", {
    "main.mjs": `
        const ascii = Buffer.alloc(2 ** 22, "a"), wide = Buffer.alloc(3 * 2 ** 21, "日"), strings = [];
        for (let i = 0; i < 10; i++) strings.push(ascii.toString(), ascii.toString("latin1"), wide.toString());
        console.log(strings.length);
        strings.length = 0;
        Bun.gc(true);
        await new Promise(setImmediate);
        const arrays = [];
        for (let i = 0; i < 1e4; i++) arrays.push(new Array(1024).fill(arrays));
        console.log(arrays.length);`,
  });
  const cwd = String(dir);
  const executable = join(cwd, "program");
  const limit = "--compile-exec-argv=--max-old-space-size=32";
  const build = [bunExe(), "build", "--compile", "--aot", limit, "main.mjs", "--outfile", executable];
  expect(await run(build, cwd)).toMatchObject({ exitCode: 0 });
  const { stdout, stderr, exitCode } = await run([executable], cwd);
  expect(stdout).toBe("30\n");
  expect(stderr).toContain("JavaScript heap out of memory");
  expect(exitCode).not.toBe(0);
}, 240_000);
