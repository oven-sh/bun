// A name that isn't found in an entry point, after files that only an earlier entry point imports.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "../../aot/harness/run";

const files = (many: number) => ({
  ...Object.fromEntries(Array.from({ length: many }, (_, i) => [`a${i}.ts`, `export class A${i} {\n  x = ${i};\n}\n`])),
  "first.ts":
    Array.from({ length: many }, (_, i) => `import { A${i} } from "./a${i}";\n`).join("") +
    `console.log(${Array.from({ length: many }, (_, i) => `new A${i}().x`).join(" + ")});\n`,
  "second.ts": `class C extends Missing {}\nimport q = Other.a;\nexport const z: number = 1;\nconsole.log(z, C, q);\n`,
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

const errors = [
  "second.ts(1,17): error TS2304: Cannot find name 'Missing'.",
  "second.ts(2,12): error TS2304: Cannot find name 'Other'.",
  "second.ts(2,12): error TS2503: Cannot find namespace 'Other'.",
];

test.concurrent.each([
  [1, "--threads=1"],
  [1, "--threads=4"],
  [60, "--threads=1"],
  [60, "--threads=4"],
] as const)("bun check --aot, %d files before, %s", async (many, threads) => {
  using dir = tempDir("check-names-in-later-entry-points", files(many));
  const { stdout, stderr, exitCode } = await run(
    [bunExe(), "check", "--aot", "--no-pretty", threads, "first.ts", "second.ts"],
    String(dir),
    { ...bunEnv, NO_COLOR: "1" },
  );
  expect((stdout + stderr).match(/^second\.ts\(.*$/gm)?.sort()).toEqual(errors);
  expect(exitCode).toBe(1);
});

test.concurrent.each([1, 60])("a build, %d files before", async many => {
  using dir = tempDir("build-names-in-later-entry-points", files(many));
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
  const told = stdout + stderr;
  expect(told).toContain("TS2304: Cannot find name 'Missing'.");
  expect(told).toContain("TS2503: Cannot find namespace 'Other'.");
  expect(exitCode).toBe(1);
});
