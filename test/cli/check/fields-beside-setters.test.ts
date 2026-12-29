// A field and a setter of one name are one property (TS2300), which is an accessor without a getter.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "of a private name",
    `export class P {
  #a = 1;
  set #a(value: number) {}
  get() { return this.#a; }
  add() { this.#a++; }
  set() { this.#a = 2; }
}
`,
    ["(2,3) TS2300", "(3,7) TS2300", "(4,18) TS2806", "(5,11) TS2806"],
  ],
  [
    "a setter and a getter of a private name",
    `export class P {
  set #a(value: number) {}
  get #a() { return 1; }
  get() { return this.#a; }
}
`,
    [],
  ],
  [
    "spread from a class",
    `class P {
  a = 1;
  set a(value: number) {}
}
const copy = { ...new P() };
copy.a;
export {};
`,
    ["(2,3) TS2300", "(3,7) TS2300", "(6,6) TS2339"],
  ],
  [
    "spread from an interface",
    `interface P { set a(value: number); a: number }
declare const p: P;
const copy = { ...p };
copy.a.toFixed();
p.a.toFixed();
export {};
`,
    ["(1,19) TS2300", "(1,37) TS2300", "(4,1) TS18048"],
  ],
])("%s", async (_, program, errors) => {
  using dir = tempDir("check-fields-beside-setters", { "tsconfig.json": tsconfig, "main.ts": program });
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
