// The names of unions in messages.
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
};

type Case = { name: string; files: Record<string, string>; errors: string[] };
// The errors are those of TypeScript 7.0.2.
const cases: Case[] = [
  {
    name: "templates that only hold a union",
    files: {
      "a.ts": `type U = "a" | "b";
type N = 1 | 2;
interface I {
  x: 1;
  y: 2;
}
export const a: \`\${U}\` = 0;
export const b: \`\${keyof I}\` = 0;
export const c: \`\${U | N}\` = 0;
export const d: \`\${N}\` = 0;
export const e: \`\${U}!\` = 0;
export const f: \`\${U}\${""}\` = 0;
`,
    },
    errors: [
      "a.ts(7,14): error TS2322: Type '0' is not assignable to type 'U'.",
      "a.ts(8,14): error TS2322: Type '0' is not assignable to type 'keyof I'.",
      "a.ts(9,14): error TS2322: Type '0' is not assignable to type '\"1\" | \"2\" | U'.",
      "a.ts(10,14): error TS2322: Type '0' is not assignable to type '\"1\" | \"2\"'.",
      "a.ts(11,14): error TS2322: Type '0' is not assignable to type '\"a!\" | \"b!\"'.",
      "a.ts(12,14): error TS2322: Type '0' is not assignable to type 'U'.",
    ],
  },
  {
    name: "aliases of one member",
    files: {
      "a.ts": `type A = | boolean;
type B =
  | { x: 1 };
type C = | ("a" | "b");
type D = boolean;
type E = | true | false;
export const a: A = 0;
export const b: B = 0;
export const c: C = 0;
export const d: D = 0;
export const e: E = 0;
`,
    },
    errors: [
      "a.ts(7,14): error TS2322: Type 'number' is not assignable to type 'boolean'.",
      "a.ts(8,14): error TS2322: Type 'number' is not assignable to type '{ x: 1; }'.",
      "a.ts(9,14): error TS2322: Type '0' is not assignable to type '\"a\" | \"b\"'.",
      "a.ts(10,14): error TS2322: Type 'number' is not assignable to type 'boolean'.",
      "a.ts(11,14): error TS2322: Type 'number' is not assignable to type 'E'.",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ files, errors }) => {
  using dir = tempDir("check-unions-in-templates-and-aliases", {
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
