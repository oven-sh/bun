// A cycle of import aliases is entered at the first alias that's checked. That's never one in a file that isn't checked, such as
// a declaration file with `skipLibCheck`.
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
};

const declarations = `export * from "./m0";
import * as m0 from "./m0";
export type C = {};
`;
const unusedFirst = `import * as unused from "./m1";
import * as n from "./m1";
export import i = n.C;
`;
const unusedLast = `import * as n from "./m1";
export import i = n.C;
import * as unused from "./m1";
`;

type Case = { name: string; m0: string; m1: Record<string, string>; options?: object; errors: string[] };
// The errors are those of TypeScript 7.0.2.
const cases: Case[] = [
  {
    name: "the first alias isn't part of the cycle",
    m0: unusedFirst,
    m1: { "m1.d.ts": declarations },
    options: { skipLibCheck: true },
    errors: [],
  },
  {
    name: "the first alias is part of the cycle",
    m0: unusedLast,
    m1: { "m1.d.ts": declarations },
    options: { skipLibCheck: true },
    errors: [
      "m0.ts(1,13): error TS2303: Circular definition of import alias 'n'.",
      "m0.ts(2,1): error TS2303: Circular definition of import alias 'i'.",
    ],
  },
  {
    name: "the declaration file is checked first",
    m0: unusedFirst,
    m1: { "m1.d.ts": declarations },
    errors: [
      "m0.ts(2,13): error TS2303: Circular definition of import alias 'n'.",
      "m0.ts(3,1): error TS2303: Circular definition of import alias 'i'.",
    ],
  },
  {
    name: "a cycle through an alias of the declaration file",
    m0: unusedFirst,
    m1: {
      "m1.d.ts": `import * as m0 from "./m0";
export import C = m0.i;
`,
    },
    options: { skipLibCheck: true },
    errors: ["m0.ts(3,1): error TS2303: Circular definition of import alias 'i'."],
  },
  {
    name: "a file with @ts-nocheck",
    m0: unusedFirst,
    m1: { "m1.ts": `// @ts-nocheck\n${declarations}` },
    errors: [],
  },
  {
    name: "a JavaScript file, with checkJs turned off",
    m0: unusedFirst,
    m1: {
      "m1.js": `export * from "./m0";
import * as m0 from "./m0";
export class C {}
`,
    },
    options: { allowJs: true, checkJs: false },
    errors: [],
  },
];

test.concurrent.each(cases)("$name", async ({ m0, m1, options, errors }) => {
  using dir = tempDir("check-aliases-in-skipped-files", {
    "m0.ts": m0,
    ...m1,
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options } }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = [...(stdout + stderr).matchAll(/^m0\.ts\(\d+,\d+\): error .*$/gm)].map(([line]) => line);
  expect(told.sort()).toEqual(errors);
  expect(exitCode).toBe(errors.length ? 1 : 0);
});
