import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const between: Record<string, string> = {
  "a sum nobody reads": "t + x;",
  "a sum nobody reads, the other way round": "x + t;",
  "a difference nobody reads": "t - x;",
  "a property nobody reads": "o.weight;",
  "a comparison nobody reads": "t < x;",
  "nothing": "",
};
const moves: Record<string, string> = {
  move: "a[j] = t;",
  swap: "const u = a[j]; a[i] = u; a[j] = t;",
  add: "a[i] += r;",
  step: "a[i] = t + 1;",
};
const programs: Record<string, string> = {};
for (const [name, text] of Object.entries(between)) {
  let program = `let calls = 0;
function counted() { const y = JSON.parse("{}"); y.valueOf = () => ++calls; return y; }
`;
  for (const [key, move] of Object.entries(moves)) {
    program += `function ${key}(a, k, x, o, n, r) { for (let q = 0; q < n; q++) { const i = k[0], j = k[1], t = a[i]; ${text} ${move} } return a.join(); }
for (const x of [counted(), 3, "s", null]) for (const o of [{ weight: 1 }, null]) {
  let answer;
  try { answer = ${key}(JSON.parse("[1,2,3]"), JSON.parse("[0,1]"), x, o, JSON.parse("3"), JSON.parse("2")); } catch (error) { answer = error.name; }
  console.log("${key}", typeof x, o !== null, answer, calls);
}
`;
  }
  programs[name] = program;
}
programs["a property of null"] = `
function entry(key) { return key > 1 ? { cost: 2, key, title: "e" + key } : undefined; }
const first = entry(4);
function costs(keys) { const sums = [5, 6]; for (const key of keys) { const found = entry(key); sums[key & 1] -= found.cost; } return sums.join("/"); }
for (const key of JSON.parse("[5,1,8,0]")) { try { console.log(costs([2, key]), first.title); } catch (error) { console.log(error.name); } }
`;

const files = Object.entries(programs).map(([name, text]) => [name, "program.mjs", text]);

test.concurrent.each(files)("elements moved beside: %s", async (_, file, text) => {
  using dir = tempDir("aot-elements-moved-beside-operators", { [file]: text });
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
