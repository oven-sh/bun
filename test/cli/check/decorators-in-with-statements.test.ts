// The body of a `with` statement isn't checked, and neither are the decorators in it, unless something outside the body asks for
// the type of a function in it.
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
  experimentalDecorators: true,
};

type Case = { name: string; source: string; errors: string[] };
// The errors are those of TypeScript 7.0.2.
const inWith = [
  "a.ts(2,1): error TS1101: 'with' statements are not allowed in strict mode.",
  "a.ts(2,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
];
const cases: Case[] = [
  {
    name: "of members and parameters",
    source: `export {};
with (1 as any) {
  class A {
    @v s = 1;
    @v m() {}
    n(@v x: number) {}
  }
}
`,
    errors: inWith,
  },
  {
    name: "of classes",
    source: `export {};
with (1 as any) {
  @v class A {}
  (class { @v s = 1 });
}
`,
    errors: inWith,
  },
  {
    name: "in a function that is called after the body",
    source: `export {};
with (1 as any) {
  var f = () => { @v class A {} };
}
f();
`,
    errors: [...inWith, "a.ts(3,20): error TS2304: Cannot find name 'v'."],
  },
];

test.concurrent.each(cases)("$name", async ({ source, errors }) => {
  using dir = tempDir("check-decorators-in-with-statements", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["a.ts"] }),
    "a.ts": source,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).split("\n").filter(line => line.includes(": error TS"));
  expect(told).toEqual(errors);
  expect(exitCode).toBe(1);
});
