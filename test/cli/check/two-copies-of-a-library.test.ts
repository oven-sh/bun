// Two versions of a package in `node_modules` are two copies of its types. Where each method returns a type that has all the methods again, comparing
// the copies nests tens of thousands of comparisons, and whenever one of them needed a return type, it copied the list of all that were in progress.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const each = (count: number, write: (index: number) => string) => Array.from({ length: count }, (_, i) => write(i));
const library = (wrappers: number, holders: number) =>
  [
    `export interface Schema<Output> {`,
    `  output: Output;`,
    ...each(wrappers, i => `  wrap${i}(): Wrapper${i}<this>;`),
    ...each(holders, i => `  hold${i}(): Holder${i}<this>;`),
    `}`,
    ...each(
      wrappers,
      i =>
        `interface Wrapper${i}<Inner extends Schema<any>> extends Schema<Inner["output"] | ${i}> { inner${i}: Inner }`,
    ),
    ...each(holders, i => `interface Holder${i}<Held> { held${i}: Held }`),
    "",
  ].join("\n");

// In a debug build only a smaller library is compared in time.
const holders = isDebug || isASAN ? 2 : 40;

test.concurrent.each([1, 8])("two copies of a library are compared, with %i threads", async threads => {
  using dir = tempDir("check-two-copies-of-a-library", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "old.ts": library(4, holders),
    "new.ts": library(4, holders),
    "main.ts": `import type * as Old from "./old";
import type * as New from "./new";
declare const schema: Old.Schema<string>;
export const same: New.Schema<string> = schema;
export const output: number = same.output;
`,
  });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const errors = (stdout + stderr).matchAll(/^(\w+\.ts)\((\d+,\d+)\): error (TS\d+)/gm);
  expect([...errors].map(([, file, at, code]) => `${file} ${at} ${code}`)).toEqual(["main.ts 5,14 TS2322"]);
});
