import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const programs: Record<string, string> = {
  "next() of an inner generator":
    "async function* g(n) { if (n === 0) { yield 0; return; } await null; const it = g(n - 1); const r = await it.next(); yield r.value + 1; }\nconsole.log((await g(40000).next()).value);\n",
  "a settled await in front of it":
    "async function* g(n) { if (n === 0) { yield 0; return; } await Promise.resolve(1); const it = g(n - 1); const r = await it.next(); yield r.value + 1; }\nconsole.log((await g(20000).next()).value);\n",
  "few levels":
    "async function* g(n) { if (n === 0) { yield 0; return; } await null; const it = g(n - 1); const r = await it.next(); yield r.value + 1; }\nlet out = []; for await (const v of g(12)) out.push(v); console.log(out.join());\n",
};

const files = Object.entries(programs).map(([name, text]) => [name, "program.mjs", text]);

test.concurrent.each(files)("async generators nested many levels deep: %s", async (_, file, text) => {
  using dir = tempDir("aot-deep-nesting-of-async-generators", { [file]: text });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", "--format=esm", file, "--outfile", "program"],
    directory,
    env,
  );
  expect(built).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), file], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
  ]);
  expect(plain).toMatchObject({ exitCode: 0 });
  expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
});
