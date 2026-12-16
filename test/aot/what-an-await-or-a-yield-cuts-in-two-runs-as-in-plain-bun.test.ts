// Expressions whose one half stands in front of an await or a yield and the other behind it: a sum and the argument it becomes, an index and the sum it was made of,
// a remainder and the comparison with zero.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { run } from "./harness/run";
import { test } from "./supported";

const modules = {
  "sum-in-front-of-an-await.mjs": `
async function down(n, a, b, c, d) {
  await 0; await 0; await 0; await 0;
  return n ? down(n - 1, await b, c, d, a) : a;
}
console.log(await down(3, 1, 2, 3, 4));
`,
  "index-in-front-of-a-yield.mjs": `
function* f(x) {
  const t = new Uint8Array(64), i = (x & 7) + 1, j = i + 1;
  t[i] = 1; t[i + 2] = 3;
  yield 0;
  t[j] = 2;
  yield t[j];
}
for (const v of JSON.parse("[3, 4]")) console.log(Array.from(f(+v)).join());
`,
  "remainder-in-front-of-a-yield.mjs": `
function* f(x) { const r = (x | 0) % 7; yield 0; yield r === 0 }
const g = [f][JSON.parse("0")];
console.log([...g(14)].join(), [...g(15)].join());
`,
};

for (const [name, text] of Object.entries(modules))
  test(`what an await or a yield cuts in two runs as in plain Bun: ${name}`, async () => {
    using folder = tempDir("what-an-await-or-a-yield-cuts-in-two-runs-as-in-plain-bun-", { [name]: text });
    const cwd = String(folder);
    const executable = join(cwd, isWindows ? "app.exe" : "app");
    const built = await run([bunExe(), "build", "--compile", "--aot", name, "--outfile", executable], cwd, bunEnv);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
    const [plain, compiled] = await Promise.all([run([bunExe(), name], cwd), run([executable], cwd)]);
    expect(plain.exitCode).toBe(0);
    expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
  });
