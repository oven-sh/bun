// A parameter property and an accessor of one name are one property (TS2300), with the type of the accessor and the modifiers of the getter.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "readonly, and a getter",
    `export class P {
  constructor(readonly a: string = "") {}
  get a() { return 1; }
  run() { const x: never = this.a; this.a = 2; }
}
`,
    ["(2,15) TS2322", "(2,24) TS2300", "(3,7) TS2300", "(4,17) TS2322", "(4,41) TS2540"],
  ],
  [
    "a getter in front",
    `export class P {
  get a() { return 1; }
  constructor(readonly a: string = "") {}
  run() { const x: never = this.a; this.a = 2; }
}
`,
    ["(2,7) TS2300", "(3,24) TS2300", "(3,24) TS2403", "(3,24) TS2687", "(4,17) TS2322", "(4,41) TS2540"],
  ],
  [
    "private, and a getter and a setter",
    `export class P {
  constructor(private a: string) {}
  get a() { return 1; }
  set a(value: number) {}
  run() { this.a = 2; }
}
new P("").a;
`,
    ["(2,23) TS2300", "(3,7) TS2300", "(4,7) TS2300"],
  ],
  [
    "a setter",
    `export class P {
  constructor(public a: string) {}
  set a(value: number) {}
  run() { const x: never = this.a; this.a = 2; }
}
`,
    ["(2,22) TS2300", "(3,7) TS2300", "(4,17) TS2322"],
  ],
  [
    "an auto accessor",
    `export class P {
  constructor(readonly a: string) {}
  accessor a: number = 1;
  run() { const x: never = this.a; this.a = 2; }
}
`,
    ["(2,24) TS2300", "(2,24) TS2687", "(3,12) TS2300", "(3,12) TS2687", "(4,17) TS2322", "(4,41) TS2540"],
  ],
  [
    "a method",
    `export class P {
  constructor(readonly a: string) {}
  a() {}
  run() { const x: never = this.a; this.a = 2; }
}
`,
    ["(2,24) TS2300", "(3,3) TS2300", "(4,17) TS2322", "(4,41) TS2540"],
  ],
  [
    "the parameter itself",
    `export class P {
  constructor(readonly a: string) { const x: never = a; }
  get a() { return 1; }
}
`,
    ["(2,24) TS2300", "(2,43) TS2322", "(3,7) TS2300"],
  ],
])("%s", async (_, program, errors) => {
  using dir = tempDir("check-parameter-properties-beside-accessors", { "tsconfig.json": tsconfig, "main.ts": program });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^main\.ts(\(\d+,\d+\)): error (TS\d+)/gm);
  expect({ told: [...told].map(([, at, code]) => `${at} ${code}`), exitCode }).toEqual({ told: errors, exitCode: 1 });
});
