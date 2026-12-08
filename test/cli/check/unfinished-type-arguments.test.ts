// A type that isn't finished among type arguments, and comparisons that look like one.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

const declarations = `declare const f: any, x: any, y: any, z: any;
declare class X {}
`;

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "new in front of a name",
    `f<new x>(1);
export {};
`,
    ["(3,7) TS1005"],
  ],
  [
    "new in front of a keyword, in parentheses",
    `(f<new symbol>(async () => await 1));
export {};
`,
    ["(3,8) TS1005"],
  ],
  [
    "new in front of an array type",
    `f<new x[]>\`a\`;
export {};
`,
    ["(3,7) TS1005"],
  ],
  [
    "new in the arguments of a new expression",
    `new f<new x>(1);
export {};
`,
    ["(3,11) TS1005"],
  ],
  [
    "abstract new",
    `f<abstract new x>(1);
export {};
`,
    ["(3,16) TS1005"],
  ],
  [
    "parameters without an arrow",
    `f<(a: x) y>(1);
export {};
`,
    ["(3,10) TS1005"],
  ],
  [
    "new in front of two arguments",
    `f<new x, y>(1);
export {};
`,
    ["(3,7) TS1005"],
  ],
  [
    "a comparison with a new expression",
    `export const r = f < new X() && y > (1);
`,
    [],
  ],
  [
    "a comparison with parentheses, on two lines",
    `export const r = f < (x)
y > (1);
`,
    [],
  ],
  [
    "a comparison with a new expression without arguments, on two lines",
    `export const r = f < new X
y > (1);
`,
    [],
  ],
])("%s", async (_, program, errors) => {
  using dir = tempDir("check-unfinished-type-arguments", {
    "tsconfig.json": tsconfig,
    "main.ts": declarations + program,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^main\.ts(\(\d+,\d+\)): error (TS\d+)/gm);
  expect({ told: [...told].map(([, at, code]) => `${at} ${code}`), exitCode }).toEqual({
    told: errors,
    exitCode: errors.length > 0 ? 1 : 0,
  });
});
