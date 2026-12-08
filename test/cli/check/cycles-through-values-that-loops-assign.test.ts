import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    types: [],
  },
});

// [what's on the way, program, errors]
const programs: [string, string, string[]][] = [
  [
    "keyof",
    `export function f(a: number) { let x; for (let k = 0; k < a; k++) x = x ? 1 : g(k); return x; }
type R = keyof ReturnType<typeof f>;
declare function g(a: number): R;
`,
    ["a.ts(1,17) TS7023", "a.ts(2,6) TS2456", "a.ts(3,32) TS2577"],
  ],
  [
    "an array type",
    `export function f(a: number) { let x; for (let k = 0; k < a; k++) x = x ? 1 : g(k); return x; }
type R = ReturnType<typeof f>[];
declare function g(a: number): R[0];
`,
    ["a.ts(1,17) TS7023", "a.ts(2,10) TS4109", "a.ts(3,32) TS2577"],
  ],
  [
    "a property of a type literal",
    `export function f(a: number) { let x; for (let k = 0; k < a; k++) x = x ? 1 : g(k); return x; }
type R = { p: ReturnType<typeof f> };
declare function g(a: number): R["p"];
`,
    ["a.ts(1,17) TS7023", "a.ts(2,12) TS2502", "a.ts(3,32) TS2577"],
  ],
  [
    "an intersection",
    `export function f(a: number) { let x; for (let k = 0; k < a; k++) x = x ? 1 : g(k); return x; }
type R = ReturnType<typeof f> & { q: 1 };
declare function g(a: number): R;
`,
    ["a.ts(1,17) TS7023", "a.ts(2,6) TS2456", "a.ts(3,32) TS2577"],
  ],
  [
    "a template literal type",
    `export function f(a: number) { let x; for (let k = 0; k < a; k++) x = x ? 1 : g(k); return x; }
type R = \`a\${ReturnType<typeof f> & string}\`;
declare function g(a: number): R;
`,
    ["a.ts(1,17) TS7023", "a.ts(2,6) TS2456", "a.ts(3,32) TS2577"],
  ],
  [
    "a conditional type",
    `export function f(a: number) { let x; for (let k = 0; k < a; k++) x = x ? 1 : g(k); return x; }
type R = ReturnType<typeof f> extends string ? 1 : 2;
declare function g(a: number): R;
`,
    ["a.ts(1,17) TS7023", "a.ts(2,6) TS2456", "a.ts(3,32) TS2577"],
  ],
  [
    "a mapped type",
    `export function f(a: number) { let x; for (let k = 0; k < a; k++) x = x ? 1 : g(k); return x; }
type R = { [K in keyof ReturnType<typeof f>]: 1 };
declare function g(a: number): R;
`,
    ["a.ts(1,17) TS7023", "a.ts(2,18) TS2313", "a.ts(2,6) TS2456", "a.ts(3,32) TS2577"],
  ],
  [
    "Awaited",
    `export function f(a: number) { let x; for (let k = 0; k < a; k++) x = x ? 1 : g(k); return x; }
type R = Awaited<ReturnType<typeof f>>;
declare function g(a: number): R;
`,
    ["a.ts(1,17) TS7023", "a.ts(2,6) TS2456", "a.ts(3,32) TS2577"],
  ],
];

// The function calls `g` in a loop, and the return type of `g` leads back to the function.
test.concurrent.each(programs.flatMap(program => [1, 8].map(threads => [...program, threads] as const)))(
  "a cycle through a value that a loop assigns and %s",
  async (_title, program, errors, threads) => {
    using dir = tempDir("check-cycles-through-loops", { "tsconfig.json": tsconfig, "a.ts": program });
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
    const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
    const told = Array.from((stdout + stderr).matchAll(/(a\.ts\(\d+,\d+\)): error (TS\d+)/g), m => `${m[1]} ${m[2]}`);
    expect({ errors: told.sort(), exitCode }).toEqual({ errors, exitCode: 1 });
  },
);
