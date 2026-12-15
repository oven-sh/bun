// TypeScript resolves the call of a decorator where it checks the class. For a class expression that's inside the type of the variable it initializes, so a decorator
// whose signature leads back to the variable is an error. The decorators were only checked at the end of the file, and nothing was reported.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "es2022",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};
const implicit = (name: string) =>
  `error TS7022: '${name}' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.`;
const unresolved = "error TS1238: Unable to resolve signature of class decorator when called as an expression.";

const decorated = `import { d } from "./c";\nexport const v = @d class {};\n`;
const d = (declaration: string) => `import { v } from "./a";\nexport function d${declaration}\n`;

// What TypeScript reports for each.
const programs: Record<string, [files: Record<string, string>, expected: string[]]> = {
  // No error in TypeScript 7.1. 7.0.2 reports TS7022 for `v` and TS2502 for `a`: the type of `a` resolves the decorator
  // again inside itself, where 7.0.2 compares `T` with its constraint. 7.1 doesn't.
  "the constraint of a type parameter": [
    { "a.ts": decorated, "c.ts": d("<T extends new (a: (typeof v)[]) => {}>(c: T): void {}") },
    [],
  ],
  "the type of a parameter": [
    { "a.ts": decorated, "c.ts": d("(c: new (a: typeof v) => {}): void {}") },
    [
      `a.ts(2,14): ${implicit("v")}`,
      "c.ts(2,27): error TS2502: 'a' is referenced directly or indirectly in its own type annotation.",
    ],
  ],
  "an inferred return type": [
    { "a.ts": decorated, "c.ts": d("(c: any) { return v; }") },
    [
      `a.ts(2,14): ${implicit("v")}`,
      "c.ts(2,17): error TS7023: 'd' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
    ],
  ],
  "a return type": [
    { "a.ts": decorated, "c.ts": d("(c: any): typeof v { return null!; }") },
    [`a.ts(2,14): ${implicit("v")}`, "c.ts(2,28): error TS2577: Return type annotation circularly references itself."],
  ],
  "a parameter that TypeScript doesn't request": [
    {
      "a.ts": `import { d } from "./c";\nexport const v = @d class { static p = 1 };\n`,
      "c.ts": `import { v } from "./a";\nimport { w } from "./z";\nexport function d(c: { a: (typeof w)[] }, x?: typeof v) {}\n`,
      "z.ts": `import { d } from "./c";\nexport const w = new (@d class {})();\n`,
    },
    [`a.ts(2,19): ${unresolved}`, `z.ts(2,24): ${unresolved}`],
  ],
  "the type of `this`": [
    {
      "a.ts": `export const v = @d class {};\nexport const w = @d class extends w {};\nexport function d(this: typeof w, c: any): void {}\n`,
    },
    [
      `a.ts(2,14): ${implicit("w")}`,
      "a.ts(2,18): error TS2506: 'w' is referenced directly or indirectly in its own base expression.",
      "a.ts(2,35): error TS2448: Block-scoped variable 'w' used before its declaration.",
    ],
  ],
  "errors found more than once": [
    {
      "a.ts": `export const v = @d class { q!: typeof v; static p = 1 };\nexport const w = new (@d class N {})();\nexport function d(c: { a: (typeof w)[] }, x?: typeof v) { (x: any) => w; }\n`,
    },
    [`a.ts(1,19): ${unresolved}`, `a.ts(2,24): ${unresolved}`],
  ],
  // The call is resolved again inside its own resolution. The decorator that it returns is resolved for the first time
  // there, so TypeScript compares `T` with its constraint, which leads back to `v`.
  "the constraint of a decorator that a call returns": [
    {
      "a.ts": `import { d } from "./c";\nexport const v = @d({ y: 1 }) class { z = 1 };\n`,
      "c.ts": d(
        "<A extends { y?: typeof v }>(x: A): <T extends new () => { z: typeof v }>(c: T) => void { return () => {}; }",
      ),
    },
    [
      `a.ts(2,14): ${implicit("v")}`,
      "c.ts(2,31): error TS2502: 'y' is referenced directly or indirectly in its own type annotation.",
      "c.ts(2,77): error TS2502: 'z' is referenced directly or indirectly in its own type annotation.",
    ],
  ],
  // The resolution inside the decorator's own doesn't compare `T` with its constraint and succeeds. The outer one
  // fails, and TypeScript keeps its signature, which returns the constraint.
  "a constraint that the class doesn't satisfy": [
    {
      "a.ts": `import { d } from "./c";\nexport const v = @d class { static p = 1; static q = v.p };\n`,
      "c.ts": d("<T extends { q: string }>(c: T): T { return c; }"),
    },
    [
      `a.ts(2,19): ${unresolved}`,
      "a.ts(2,19): error TS1270: Decorator function return type '{ q: string; }' is not assignable to type 'void | typeof v'.",
      "a.ts(2,54): error TS2448: Block-scoped variable 'v' used before its declaration.",
    ],
  ],
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const [files, expected] = programs[name];
  using dir = tempDir("check-decorators-in-cycles", { "tsconfig.json": JSON.stringify({ compilerOptions }), ...files });
  for (const threads of [1, 2, 4, 8, 64]) {
    const { stdout } = await run([bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."], String(dir), {
      ...bunEnv,
      NO_COLOR: "1",
    });
    expect(
      stdout
        .split("\n")
        .filter(line => line.includes("error TS"))
        .sort(),
    ).toEqual(expected);
  }
});
