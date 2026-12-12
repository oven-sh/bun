import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const sums: Record<string, string> = {
  "twice": "t + t",
  "twice and once": "t + t + t",
  "with another shift": "t + u",
  "with what is carried": "t + c",
  "once": "t",
};
const programs: Record<string, string> = {};
for (const [name, sum] of Object.entries(sums)) {
  let program = `const b = [], d = [];
for (let i = 0; i < 40; i++) { b[i] = (i * 53 + 9) % 200; d[i] = (i * 29 + 3) % 250; }
const list = () => b.map((_, i) => i * 700 + 1);
`;
  for (const bits of [14, 16, 18, 20]) {
    program += `function f${bits}(b, d, k, r, o, c, n) { for (let i = 0; i < n; i++) { const t = (b[i] * k + r) >> ${bits}; const u = (d[i] * k + r) >> ${bits}; o[i] = ${sum}; c += o[i]; } return c; }
console.log(${bits}, f${bits}(b, d, 25000, 16384, list(), 0, 40), f${bits}(b, d, 19001, 3, list(), 1, 39));
{ const o = list(); f${bits}(b, d, 25000, 16384, o, 0, 40); console.log(o.join()); }
`;
  }
  programs[name] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.mjs", text]);

test.concurrent.each(files)("a shift that a sum takes: %s", async (_, file, text) => {
  using dir = tempDir("aot-shifts-added-to-themselves", { [file]: text });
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
