import { readWrites } from "_util/read-writes";
import { expect } from "bun:test";
import { bunExe, isLinux, tempDir } from "harness";
import { test } from "./supported";

const files = {
  "package.json": `{ "name": "written-at-once" }`,
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "nothingOfThisName": true } }`,
  "node_modules/@types/bun/package.json": `{ "name": "@types/bun", "version": "1.0.0", "types": "index.d.ts" }`,
  "node_modules/@types/bun/index.d.ts": `declare module "bun:test" {
  export function test(name: string, run: () => void): void;
  export function expect(value: unknown): { toBe(expected: unknown): void };
}
declare var console: { log(...data: unknown[]): void };
`,
  "one.test.ts": `import { expect, test } from "bun:test";\ntest("one", () => { expect(1).toBe(1); });\n`,
  "main.ts": `console.log(1);\n`,
};

test.skipIf(!isLinux)("the warnings in front of a test run are one write", async () => {
  using dir = tempDir("written-at-once", files);
  const { writes, exitCode } = await readWrites([bunExe(), "test", "--aot"], String(dir));
  const warnings = writes.filter(it => it.includes("TS5023"));
  expect(warnings).toEqual([expect.stringContaining("warn: TS5023: Unknown compiler option 'nothingOfThisName'.")]);
  expect(warnings[0]).toContain(`"nothingOfThisName": true`);
  expect(warnings[0]).toContain("tsconfig.json:1:");
  expect(writes.join("")).toContain(" 1 pass");
  expect(exitCode).toBe(0);
});

test.skipIf(!isLinux)("the errors that stop a build are one write", async () => {
  using dir = tempDir("written-at-once", files);
  const { writes, exitCode } = await readWrites(
    [bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", "out"],
    String(dir),
  );
  const errors = writes.filter(it => it.includes("TS5023"));
  expect(errors).toEqual([expect.stringContaining("error: TS5023: Unknown compiler option 'nothingOfThisName'.")]);
  expect(errors[0]).toContain("tsconfig.json:1:");
  expect(exitCode).toBe(1);
});
