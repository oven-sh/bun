// An ambient module that re-exports by a relative name, in a later entry point. Whether a file imports such a name decides what is reported.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "../../aot/harness/run";

const relative =
  "error TS2439: Import or export declaration in an ambient module declaration cannot reference module through relative module name.";

const files = (many: number, statement: string) => ({
  ...Object.fromEntries(Array.from({ length: many }, (_, i) => [`a${i}.ts`, `export class A${i} {\n  x = ${i};\n}\n`])),
  "first.ts":
    Array.from({ length: many }, (_, i) => `import { A${i} } from "./a${i}";\n`).join("") +
    `console.log(${Array.from({ length: many }, (_, i) => `new A${i}().x`).join(" + ")});\n`,
  "second.ts": `declare module "ambient" {\n  ${statement}\n}\n`,
  "d.ts": "export const y = 1;\n",
  "tsconfig.json": JSON.stringify({
    compilerOptions: {
      strict: true,
      noEmit: true,
      target: "esnext",
      module: "esnext",
      moduleResolution: "bundler",
      lib: ["esnext"],
      types: [],
      skipLibCheck: true,
    },
  }),
});

const statements: [string, string][] = [
  ["a name", `export { y } from "./d";`],
  ["every name", `export * from "./d";`],
  ["a namespace", `export * as n from "./d";`],
];

test.concurrent.each(
  statements.flatMap(([title, statement]) =>
    [1, 60].flatMap(many => ["--threads=1", "--threads=4"].map(threads => [title, many, threads, statement] as const)),
  ),
)("bun check --aot: %s, %d files before, %s", async (_, many, threads, statement) => {
  using dir = tempDir("check-ambient-modules-in-later-entry-points", files(many, statement));
  const { stdout, stderr, exitCode } = await run(
    [bunExe(), "check", "--aot", "--no-pretty", threads, "first.ts", "second.ts"],
    String(dir),
    { ...bunEnv, NO_COLOR: "1" },
  );
  expect((stdout + stderr).match(/^\S+\(\d+,\d+\): error .*$/gm)).toEqual([`second.ts(2,3): ${relative}`]);
  expect(exitCode).toBe(1);
});

test.concurrent.each(statements)("a build: %s", async (_, statement) => {
  using dir = tempDir("build-ambient-modules-in-later-entry-points", files(60, statement));
  const { stdout, stderr, exitCode } = await run(
    [
      bunExe(),
      "build",
      "--no-install",
      "--compile",
      "--aot",
      "./first.ts",
      "./second.ts",
      `--outfile=${join(String(dir), "out")}`,
    ],
    String(dir),
    { ...bunEnv, NO_COLOR: "1" },
  );
  expect(stdout + stderr).toContain(relative.replace("error ", ""));
  expect(exitCode).toBe(1);
});
