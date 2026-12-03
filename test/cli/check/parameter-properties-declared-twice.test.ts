// Two parameter properties of one name are one property (TS2300), with the modifiers of the first.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "readonly, then public",
    `export class P {
  constructor(readonly a: number, public a: number) {}
  set() { this.a = 2; }
}
`,
    ["(2,24) TS2300", "(2,24) TS2687", "(2,42) TS2300", "(2,42) TS2687", "(3,16) TS2540"],
  ],
  [
    "public, then readonly",
    `export class P {
  constructor(public a: number, readonly a: number) {}
  set() { this.a = 2; }
}
`,
    ["(2,22) TS2300", "(2,22) TS2687", "(2,42) TS2300", "(2,42) TS2687"],
  ],
  [
    "private, then public",
    `class P {
  constructor(private a: number, public a: number) {}
}
new P(1, 2).a;
export {};
`,
    ["(2,23) TS2300", "(2,23) TS2687", "(2,41) TS2300", "(2,41) TS2687", "(4,13) TS2341"],
  ],
  [
    "the second is optional",
    `class P {
  constructor(public a: number, public a?: number) {}
}
export const p: { a: number } = new P(1);
`,
    ["(2,22) TS2300", "(2,22) TS2687", "(2,40) TS2300", "(2,40) TS2403", "(2,40) TS2687", "(4,14) TS2322"],
  ],
  [
    "in an overload of the constructor",
    `export class P {
  constructor(readonly a: number);
  constructor(public a: number, b?: number) {}
  set() { this.a = 2; }
}
`,
    ["(2,15) TS2369", "(2,24) TS2300", "(2,24) TS2687", "(3,22) TS2300", "(3,22) TS2687", "(4,16) TS2540"],
  ],
])("%s", async (_, program, errors) => {
  using dir = tempDir("check-parameter-properties-declared-twice", { "tsconfig.json": tsconfig, "main.ts": program });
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
