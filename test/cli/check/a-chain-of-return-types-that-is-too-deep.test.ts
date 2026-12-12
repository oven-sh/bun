import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

// The return type of each function leads to the next one's. TypeScript stops when 100 of them are being instantiated, reports that
// where it stops, and keeps the types. The checker didn't report it in a loop, and computed the rest of the chain again for each
// function, which took longer than anybody waits.
// This is what `tsc --singleThreaded` 7.1 prints. With four checkers it reports one more, at line 197: the checker of main.ts
// instantiates `NonNullable<any>` for the first time there, under 99 other instantiations. A single one does it in the lib files.
test.each([1, 8])("a chain of 240 return types, %d threads", async threads => {
  const size = 240;
  const link = (i: number) =>
    i % 2 === 0
      ? `export function f${i}(a: number) { let x = null, y = []; for (const q of [1, 2, a]) { y.push(x); x = q > 1 ? f${i + 1}(q) : y[0]; } return [x, y.length]; }\n`
      : `export type R${i} = ReturnType<typeof f${i + 1}>; export function f${i}(a: number): R${i} { return f${i + 1}(a); }\n`;
  const main = Array.from({ length: size }, (_, i) => link(i)).join("");
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve" };
  using dir = tempDir("check-chain-of-return-types", {
    "tsconfig.json": JSON.stringify({ compilerOptions }),
    "main.ts": main + `export function f${size}(a: number) { return a; }\n`,
  });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from((stdout + stderr).matchAll(/main\.ts\(\d+,\d+\): error TS\d+/g), ([error]) => error);
  expect({ errors, exitCode }).toEqual({ errors: ["main.ts(199,109): error TS5114"], exitCode: 1 });
});
