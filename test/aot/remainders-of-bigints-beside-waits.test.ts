import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const kinds: Record<string, [string, string, string]> = {
  "async generators": ["async function*", "await 0;", "yield"],
  "async functions": ["async function", "await 0;", "return"],
  "generators": ["function*", "yield 0n;", "yield"],
};
const places = [
  ["", "W", ""],
  ["W", "W", "W"],
  ["", "", "W"],
  ["", "W", "W"],
];
const programs: Record<string, string> = {};
for (const [kind, [keyword, wait, give]] of Object.entries(kinds)) {
  let program = `const input = JSON.parse("[3]")[0], n = BigInt(process.argv.length);\nconst last = async g => { if (!g[Symbol.asyncIterator] && !g[Symbol.iterator]) return g; let v; for await (v of g); return v; };\n`;
  let index = 0;
  for (const [a, b, c] of places)
    for (const select of ["r >= z ? r : b + r", "r >= z ? r : r + b"]) {
      program +=
        `${keyword} f${index}(x, y) { const a = x + 0n, b = y + 0n; ${a} const z = x - x; ${b} const r = a % b; ${c} ${give} ${select}; }
for (let i = 0; i < input; i++) console.log(${index}, await last(await f${index}(-n * 50n - BigInt(i), n * 7n)), await last(await f${index}((n << 70n) + BigInt(i), n * -7n)));
`.replace(/\bW\b/g, wait);
      index++;
    }
  programs[kind] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.mjs", text]);

test.concurrent.each(files)("a remainder of BigInts beside a wait: %s", async (_, file, text) => {
  using dir = tempDir("aot-remainders-of-bigints-beside-waits", { [file]: text });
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
