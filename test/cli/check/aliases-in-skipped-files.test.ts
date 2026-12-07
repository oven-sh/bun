// A cycle of import aliases is entered at the first alias that's checked. With `skipLibCheck`, that's never one in a declaration
// file.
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

type Case = { name: string; m0: string; m1: string; skipLibCheck: boolean; errors: string[] };
// The errors are those of TypeScript 7.0.2.
const cases: Case[] = [
  {
    name: "the first alias isn't part of the cycle",
    m0: unusedFirst,
    m1: declarations,
    skipLibCheck: true,
    errors: [],
  },
  {
    name: "the first alias is part of the cycle",
    m0: unusedLast,
    m1: declarations,
    skipLibCheck: true,
    errors: [
      "m0.ts(1,13): error TS2303: Circular definition of import alias 'n'.",
      "m0.ts(2,1): error TS2303: Circular definition of import alias 'i'.",
    ],
  },
  {
    name: "the declaration file is checked first",
    m0: unusedFirst,
    m1: declarations,
    skipLibCheck: false,
    errors: [
      "m0.ts(2,13): error TS2303: Circular definition of import alias 'n'.",
      "m0.ts(3,1): error TS2303: Circular definition of import alias 'i'.",
    ],
  },
  {
    name: "a cycle through an alias of the declaration file",
    m0: unusedFirst,
    m1: `import * as m0 from "./m0";
export import C = m0.i;
`,
    skipLibCheck: true,
    errors: ["m0.ts(3,1): error TS2303: Circular definition of import alias 'i'."],
  },
];

test.concurrent.each(cases)("$name", async ({ m0, m1, skipLibCheck, errors }) => {
  using dir = tempDir("check-aliases-in-skipped-files", {
    "m0.ts": m0,
    "m1.d.ts": m1,
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, skipLibCheck } }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = [...(stdout + stderr).matchAll(/^m0\.ts\(\d+,\d+\): error .*$/gm)].map(([line]) => line);
  expect(told.sort()).toEqual(errors);
  expect(exitCode).toBe(errors.length ? 1 : 0);
});
