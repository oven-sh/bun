// An expression that doesn't satisfy its type is elaborated first, and its type is printed only if no part of it is to blame. Printing it can close a circularity (TS7022).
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

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, object, Record<string, string>, string[]]>([
  [
    "a property is to blame",
    {},
    {
      "main.ts": `export const value = { a: 1, get b() { return this.c }, [Symbol.iterator]: 1 } satisfies Record<string, { c: number }>;
`,
    },
    ["main.ts(1,24) TS2322", "main.ts(1,57) TS2418"],
  ],
  [
    "the last property is to blame",
    {},
    {
      "main.ts": `export const value = { get b() { return 1 }, [Symbol.iterator]: 1, d: "" } satisfies Record<string, number>;
`,
    },
    ["main.ts(1,68) TS2322"],
  ],
  [
    "a property beside a method that reads the variable",
    {},
    {
      "main.ts": `export const value = { b() { return value.a }, a: 1 } satisfies { a: string };
`,
    },
    ["main.ts(1,48) TS2322"],
  ],
  [
    "a method that reads the variable is to blame",
    {},
    {
      "main.ts": `export const value = { b() { return value.a }, a: 1 } satisfies Record<string, number>;
`,
    },
    ["main.ts(1,14) TS7022", "main.ts(1,24) TS2322", "main.ts(1,24) TS7023"],
  ],
  [
    "nothing is to blame",
    {},
    {
      "main.ts": `export const value = { get b() { return 1 }, [Symbol.iterator]: 1 } satisfies number;
`,
    },
    ["main.ts(1,14) TS7022", "main.ts(1,69) TS1360"],
  ],
  [
    "it satisfies the type",
    {},
    {
      "main.ts": `export const value = { get b() { return 1 }, [Symbol.iterator]: 1 } satisfies Record<string, number>;
`,
    },
    [],
  ],
])("%s", async (_, options, files, errors) => {
  using dir = tempDir("check-satisfies-that-elaborates", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options } }),
  });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/gm);
  const order = (a: string[], b: string[]) =>
    a[1] === b[1] ? +a[2] - +b[2] || +a[3] - +b[3] || (a[4] < b[4] ? -1 : 1) : a[1] < b[1] ? -1 : 1;
  const sorted = [...told].sort(order);
  expect(sorted.map(([, file, line, column, code]) => `${file}(${line},${column}) ${code}`)).toEqual(errors);
});
