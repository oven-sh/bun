import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";

const main = (load: string) => `function load(p) { return ${load}; }
const module = await load(process.argv[2] ?? "good.mjs");
console.log(module.name);
`;
const files = {
  "res/good.mjs": `export const name = "good";\n`,
  "res/wrong.ts": `function take(x: number, y: string): void;
function take(x: string): void;
function take(...all: unknown[]): void {
  console.log("took " + all.length);
}
take(true, 5);
export const name = "wrong";
`,
};

async function build(dir: string) {
  const executable = join(dir, isWindows ? "main.exe" : "main");
  const command = [bunExe(), "build", "--compile", "--aot", "--outfile", executable, "main.mjs"];
  const { stdout, stderr, exitCode } = await run(command, dir, bunEnv);
  return { executable, output: stdout + stderr, exitCode };
}

test("a type error in a file that only a computed import can load is a warning", async () => {
  using dir = tempDir("aot-type-error-behind-computed-import", {
    ...files,
    "main.mjs": main(`import("./res/" + p)`),
  });
  const { executable, output, exitCode } = await build(String(dir));
  expect(output).toContain("warn: TS2345");
  expect(exitCode).toBe(0);
  for (const [file, printed] of [
    ["good.mjs", "good\n"],
    ["wrong.ts", "took 2\nwrong\n"],
  ]) {
    const ran = await run([executable, file], String(dir), bunEnv);
    expect({ stdout: ran.stdout, exitCode: ran.exitCode }).toEqual({ stdout: printed, exitCode: 0 });
  }
}, 120_000);

test("it stops the build where tsconfig.json includes the file", async () => {
  using dir = tempDir("aot-type-error-behind-computed-import", {
    ...files,
    "tsconfig.json": `{ "include": ["res"] }`,
    "main.mjs": main(`import("./res/" + p)`),
  });
  const { output, exitCode } = await build(String(dir));
  expect(output).toContain("error: TS2345");
  expect(exitCode).toBe(1);
}, 120_000);

test("it stops the build where a file that tsconfig.json includes imports the file", async () => {
  using dir = tempDir("aot-type-error-behind-computed-import", {
    ...files,
    "res/index.ts": `export * from "./wrong.ts";\n`,
    "tsconfig.json": `{ "include": ["res/index.ts"] }`,
    "main.mjs": main(`import("./res/" + p)`),
  });
  const { output, exitCode } = await build(String(dir));
  expect(output).toContain("error: TS2345");
  expect(exitCode).toBe(1);
}, 120_000);

test("it stops the build where the program names the file in a type", async () => {
  using dir = tempDir("aot-type-error-behind-computed-import", {
    ...files,
    "main.mjs": `import { load } from "./load.ts";\nconsole.log((await load("good.mjs")).name);\n`,
    "load.ts": `import type * as Wrong from "./res/wrong.ts";
export const load = (p: string): Promise<typeof Wrong> => import("./res/" + p);
`,
  });
  const { output, exitCode } = await build(String(dir));
  expect(output).toContain("error: TS2345");
  expect(exitCode).toBe(1);
}, 120_000);

test("it stops the build where the program also imports the file by its name", async () => {
  using dir = tempDir("aot-type-error-behind-computed-import", {
    ...files,
    "main.mjs": `import "./res/wrong.ts";\n` + main(`import("./res/" + p)`),
  });
  const { output, exitCode } = await build(String(dir));
  expect(output).toContain("error: TS2345");
  expect(exitCode).toBe(1);
}, 120_000);
