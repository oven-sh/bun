import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const find = `const flag: boolean = Date.now() < 0;
let count = 0;
export function find() {
  let found: string | number = 1;
  for (const at of "a") if (flag) found = "s";
  if (typeof found === "number") count++;
  else count--;
  return found;
}
`;

const padding = Array.from(
  { length: 400 },
  (_, i) => `export function pad${i}(a: number): number { return a * ${i} + 1; }\n`,
).join("");

async function buildOnThreads(main: string, threads: number[], found = find) {
  const dir = tempDir("aot-types-after-loops", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
    "find.ts": found,
    "main.ts": main + padding,
  });
  const cwd = String(dir);
  const results = await Promise.all(
    threads.map(count =>
      run(
        [bunExe(), "build", "--compile", "--aot", `--aot-threads=${count}`, "main.ts", "--outfile", `${count}/program`],
        cwd,
        { ...bunEnv, NO_COLOR: "1" },
      ),
    ),
  );
  return { dir, cwd, results };
}

const threads = [1, 2, 8];

test("a build reports the type after a loop of another file on any number of threads", async () => {
  const main = `import { find } from "./find";\nconst found: number = find();\nconsole.log(found);\n`;
  const { dir, results } = await buildOnThreads(main, threads);
  using _ = dir;
  for (const { exitCode, stdout, stderr } of results) {
    expect(stdout + stderr).toContain("TS2322: Type 'string | number' is not assignable to type 'number'");
    expect(exitCode).toBe(1);
  }
});

test("a build reports an array whose type the checker can't determine on any number of threads", async () => {
  const early = `export const early = find();
export function find() {
  let list = [];
  for (const at of "a") list.push(1);
  if (Date.now() < 0) for (const at of "b") list = list.filter(Boolean);
  return list;
}
`;
  const main = `import { find } from "./find";\nconsole.log(find());\n`;
  const { dir, results } = await buildOnThreads(main, threads, early);
  using _ = dir;
  for (const { exitCode, stdout, stderr } of results) {
    expect(stdout + stderr).toContain("TS7034: Variable 'list' implicitly has type 'any[]'");
    expect(exitCode).toBe(1);
  }
});

test("an executable is the same whatever number of threads built it", async () => {
  const main = `import { find } from "./find";
class Held {
  found = find();
  get() {
    return this.found;
  }
}
console.log(new Held().get());
`;
  const { dir, cwd, results } = await buildOnThreads(main, threads);
  using _ = dir;
  expect(results.map(result => result.exitCode)).toEqual([0, 0, 0]);
  const [first, ...others] = threads.map(count => readFileSync(join(cwd, `${count}/program`)));
  for (const other of others) expect(other.equals(first)).toBe(true);
  expect((await run([join(cwd, "1/program")], cwd, bunEnv)).stdout).toBe("1\n");
});
