import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { test } from "./harness/default-timeout";

// Compiled code makes and settles promises without asking for hooks.
const program = `
  const types = [];
  const hook = require("node:async_hooks").createHook({ init: (id, type) => types.push(type) }).enable();
  Promise.resolve();
  process.nextTick(() => {});
  hook.disable();
  console.log(types.join());
  try {
    require("node:v8").promiseHooks.onInit(() => {})();
    console.log("hooked");
  } catch (error) {
    console.log(error.code);
  }`;

async function run(cmd: string[], cwd: string) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { lines: stdout.split("\n").filter(Boolean), stderr, exitCode };
}

test("--aot", async () => {
  using dir = tempDir("no-promise-hooks", { "program.cjs": program });
  const cwd = String(dir);
  const executable = join(cwd, "program");
  expect(await run([bunExe(), "run", "program.cjs"], cwd)).toMatchObject({
    lines: ["PROMISE,TickObject", "hooked"],
    exitCode: 0,
  });
  const build = [bunExe(), "build", "--compile", "--aot", "program.cjs", "--outfile", executable];
  expect(await run(build, cwd)).toMatchObject({ exitCode: 0 });
  expect(await run([executable], cwd)).toMatchObject({ lines: ["TickObject", "ERR_NOT_IMPLEMENTED"], exitCode: 0 });
}, 240_000);
