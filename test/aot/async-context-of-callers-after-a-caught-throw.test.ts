import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const throwers = ['JSON.parse("[1]", throws)', '"a".replace(/a/, throws)', "[1].map(throws)"];
const starts = ["await 0;", "await Promise.resolve();"];
const callers: Record<string, string> = {
  "returns what it awaited": "const r = await callee(); return r;",
  "awaits in a try": "try { await callee(); } catch {} return 1;",
  "returns the await": "return await callee();",
};
const programs: Record<string, string> = {};
for (const thrower of throwers)
  for (const start of starts)
    for (const [name, caller] of Object.entries(callers)) {
      programs[`${thrower}, ${start} ${name}`] = `import { AsyncLocalStorage } from "node:async_hooks";
const store = new AsyncLocalStorage();
const throws = () => { throw 1; };
async function callee() { ${start} try { ${thrower}; } catch {} store.enterWith("in"); await 0; return store.getStore(); }
async function middle() { ${caller} }
async function outer() { await 0; const r = await middle(); return [r, store.getStore()]; }
console.log(JSON.stringify(await outer()), String(store.getStore()));
`;
    }

const files = Object.entries(programs).map(([name, text]) => [name, "program.mjs", text]);

test.concurrent.each(files)(
  "the async context of awaiting callers after a throw that their callee caught: %s",
  async (_, file, text) => {
    using dir = tempDir("aot-async-context-of-callers-after-a-caught-throw", { [file]: text });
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
  },
);
