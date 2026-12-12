// `export =` is only allowed at the top level of a file or a module declaration. One that is misplaced in a block is still
// what the file exports, so TypeScript looks its name up. `bun check` always does.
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

type Case = { name: string; text: string; errors: string[] };
// The errors are those of TypeScript 7.1, which checks what every `export =` exports. TypeScript 7.0.2 doesn't look
// some of the missing names up, and it reports the type `I` in `export = I.z` as used as a value (TS2693).
const cases: Case[] = [
  {
    name: "a missing name in a block",
    text: `export {};
{
  export = y;
}
`,
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "the first name of a missing path",
    text: `export const c = 1;
if (c) {
  export = y.z;
}
`,
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a name that is spelled like another one",
    text: `export {};
const yyyyyy = 1;
for (;;) {
  export = yyyyyyy;
}
`,
    errors: [
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,12): error TS2552: Cannot find name 'yyyyyyy'. Did you mean 'yyyyyy'?",
    ],
  },
  {
    name: "a type in place of a namespace",
    text: `export {};
interface I {
  z: 1;
}
label: {
  export = I.z;
}
`,
    errors: ["a.ts(6,3): error TS1231: An export assignment must be at the top level of a file or module declaration."],
  },
  {
    name: "the first of two",
    text: `export {};
{
  export = y;
  export = w;
}
`,
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,12): error TS2300: Duplicate identifier 'export='.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,12): error TS2300: Duplicate identifier 'export='.",
      "a.ts(4,12): error TS2304: Cannot find name 'w'.",
    ],
  },
  {
    name: "behind a throw statement",
    text: `export {};
throw 1;
{
  export = y;
}
`,
    errors: [
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a function's",
    text: `export {};
function f() {
  export = y;
}
`,
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "an import that isn't found",
    text: `import { q } from './none';
{
  export = q.z;
}
`,
    errors: [
      "a.ts(1,19): error TS2307: Cannot find module './none' or its corresponding type declarations.",
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
    ],
  },
  {
    name: "a script's",
    text: `{
  export = y;
}
`,
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a name that is declared",
    text: `export {};
const c = 1;
{
  export = c;
}
`,
    errors: ["a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration."],
  },
];

test.concurrent.each(cases)("$name", async ({ text, errors }) => {
  using dir = tempDir("check-misplaced-export-equals", {
    "a.ts": text,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = [...(stdout + stderr).matchAll(/^(\w+\.ts)\((\d+),(\d+)\): error .*$/gm)];
  const sorted = told.sort((x, y) => +x[2] - +y[2] || +x[3] - +y[3] || (x[0] < y[0] ? -1 : 1));
  expect(sorted.map(([line]) => line)).toEqual(errors);
  expect(exitCode).toBe(1);
});
