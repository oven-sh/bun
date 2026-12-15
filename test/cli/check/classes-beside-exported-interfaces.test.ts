// A class that is not exported and an exported interface of its name are two types (TS2395). What the interface extends is not inherited by the class.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "a class that is not exported",
    `class Base { hello() {} }
class Local { own = 1 }
export interface Local extends Base {}
declare const value: Local;
value.own;
value.hello();
new Local().hello();
export {};
`,
    ["(2,7) TS2395", "(3,18) TS2395", "(6,7) TS2339", "(7,13) TS2339"],
  ],
  [
    "neither is exported",
    `class Base { hello() {} }
class Local { own = 1 }
interface Local extends Base {}
declare const value: Local;
value.own;
value.hello();
new Local().hello();
export {};
`,
    [],
  ],
  [
    "both are exported",
    `class Base { hello() {} }
export class Local { own = 1 }
export interface Local extends Base {}
declare const value: Local;
value.own;
value.hello();
new Local().hello();
`,
    [],
  ],
])("%s", async (_, program, errors) => {
  using dir = tempDir("check-classes-beside-exported-interfaces", { "tsconfig.json": tsconfig, "main.ts": program });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^main\.ts(\(\d+,\d+\)): error (TS\d+)/gm);
  expect({ told: [...told].map(([, at, code]) => `${at} ${code}`), exitCode }).toEqual({
    told: errors,
    exitCode: errors.length > 0 ? 1 : 0,
  });
});
