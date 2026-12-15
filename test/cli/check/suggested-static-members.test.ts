// TS2576 suggests a member that is declared static, not one that the constructor's interface declares.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "a class of the library",
    `export class Task extends Promise<number> {
  static own() {}
  all1() { this.all([]); }
  all2() { this["all"]; }
  own1() { this.own(); }
}
`,
    ["(3,17) TS2551", "(4,17) TS2551", "(5,17) TS2576"],
  ],
  [
    "a constructor of an interface type",
    `interface PointConstructor { new (): Point; from(): void }
interface Point { x: 1 }
declare const Point: PointConstructor;
export class Named extends Point {
  static own() {}
  run() { this.from(); this.own(); this.x; }
}
`,
    ["(6,16) TS2339", "(6,29) TS2576"],
  ],
  [
    "a class",
    `class Base { static of() {} }
export class Derived extends Base { run() { this.of(); this["of"]; } }
`,
    ["(2,50) TS2576", "(2,56) TS2576"],
  ],
])("%s", async (_, program, errors) => {
  using dir = tempDir("check-suggested-static-members", { "tsconfig.json": tsconfig, "main.ts": program });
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
