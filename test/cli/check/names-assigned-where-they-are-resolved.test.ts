// Names that are only assigned, but count as used because TypeScript evaluates or searches what assigns them.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
  skipLibCheck: true,
  noUnusedLocals: true,
};

type Case = { name: string; files: Record<string, string>; errors: string[] };
// The errors are those of TypeScript 7.0.2.
const cases: Case[] = [
  {
    name: "a name assigned in a template",
    files: {
      "a.ts": `let a: number;
export const s = \`\${(a = 1)}\`;
let b: number;
export const t = \`\${b = 1}\`;
let c: number;
c = 1;
`,
    },
    errors: ["a.ts(5,5): error TS6133: 'c' is declared but its value is never read."],
  },
  {
    name: "every name of a declaration",
    files: {
      "a.ts": `export function f() {
  let a, b;
  return \`\${a = 1} \${b = 2}\`;
}
export function g() {
  let a, b;
  a = b = 1;
}
`,
    },
    errors: [
      "a.ts(2,10): error TS6133: 'b' is declared but its value is never read.",
      "a.ts(6,3): error TS6199: All variables are unused.",
    ],
  },
  {
    name: "a name read in a template before an inner one is declared",
    files: {
      "a.ts": `const a = "";
export function f(x = \`\${a}\`) {
  const a = 1;
  return x;
}
let b: number;
export function g(x = \`\${(b = 1)}\`) {
  let b: number;
  return x;
}
`,
    },
    errors: [
      "a.ts(3,9): error TS6133: 'a' is declared but its value is never read.",
      "a.ts(8,7): error TS6133: 'b' is declared but its value is never read.",
    ],
  },
  {
    name: "a name assigned in a shift",
    files: {
      "a.ts": `let a: number;
export const s = 1 << (a = 1);
let b: number;
export const t = "" << (b = 1);
let c: string;
export const u = 1 >> (c = "");
let d: number, e: number, f: number;
let n = 1;
n <<= d = 1;
let s1 = "";
s1 <<= e = 1;
export const v = n >>> (f = 1);
`,
    },
    errors: [
      "a.ts(3,5): error TS6133: 'b' is declared but its value is never read.",
      "a.ts(4,18): error TS2362: The left-hand side of an arithmetic operation must be of type 'any', 'number', 'bigint' or an enum type.",
      "a.ts(5,5): error TS6133: 'c' is declared but its value is never read.",
      "a.ts(6,23): error TS2363: The right-hand side of an arithmetic operation must be of type 'any', 'number', 'bigint' or an enum type.",
      "a.ts(7,16): error TS6133: 'e' is declared but its value is never read.",
      "a.ts(11,1): error TS2362: The left-hand side of an arithmetic operation must be of type 'any', 'number', 'bigint' or an enum type.",
    ],
  },
  {
    name: "a name assigned where a tested function is searched for",
    files: {
      "a.ts": `declare const x: { f(): void; g(): void };
export function test() {
  let a, b, c, d, e, f;
  if (x.f) {
    ({ e } = { e: 1 });
    ({ f: f } = { f: 1 });
    a = () => x.f();
    b = 1;
  }
  if (x.f && (c = x.g)) {
    d = 1;
  }
}
`,
    },
    errors: [
      "a.ts(3,10): error TS6133: 'b' is declared but its value is never read.",
      "a.ts(3,19): error TS6133: 'e' is declared but its value is never read.",
      "a.ts(10,7): error TS2774: This condition will always return true since this function is always defined. Did you mean to call it instead?",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ files, errors }) => {
  using dir = tempDir("check-names-assigned-where-they-are-resolved", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect((stdout + stderr).split(/\r?\n/).filter(line => line.includes(": error TS"))).toEqual(errors);
  expect(exitCode).toBe(1);
});
