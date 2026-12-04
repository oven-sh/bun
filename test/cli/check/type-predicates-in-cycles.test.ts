// A statement that only calls `f` leads to the body of `f`, whose type predicate TypeScript infers there.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  types: [],
};

test.concurrent.each([
  [
    "the function returns a variable whose initializer leads to the statement",
    {
      "c.ts": "export function f6(a: number) { return 1; }\n",
      "e.ts": `import { f3 } from "./g";
export const v1 = f3(0) ?? 3n;
export function f1(a: number) { return a ? v1 : undefined; }
`,
      "g.ts": `import { f6 } from "./c";
import { f1 } from "./e";
f1(0);
export const v3 = f6(0) ?? 1;
export function f3(a: number) { return a ? v3 : "s"; }
`,
    },
    [],
  ],
  [
    "through more variables and functions of three files",
    {
      "c.ts": `import { f5 } from "./g";
export const v4 = f5(0) ?? ({ x: { y: null } });
export function f4(a: number) { return a ? v4 : ({ x: 1 }); }
export function f6(a: number) { return 1; }
`,
      "e.ts": `import { f3 } from "./g";
export const v1 = f2(0) ?? 3n;
export function f1(a: number) { return a ? v1 : undefined; }
export const v2 = f3(0) ?? [1, "a"];
export function f2(a: number) { return a ? v2 : ({}); }
`,
      "g.ts": `import { f4, f6 } from "./c";
import { f1 } from "./e";
export const v3 = f4(0) ?? [];
export function f3(a: number) { return a ? v3 : (() => 1); }
f1("s");
export const v5 = f6(0) ?? 3n;
export function f5(a: number) { return a ? v5 : [1, "a"]; }
`,
    },
    ["g.ts(5,4): error TS2345"],
  ],
] as const)(
  "%s",
  async (_, files, expected) => {
    using dir = tempDir("check-type-predicates-in-cycles", {
      "tsconfig.json": JSON.stringify({ compilerOptions }),
      ...files,
    });
    for (const threads of [1, 2, 8]) {
      const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
      const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
      const errors = Array.from((stdout + stderr).matchAll(/\w+\.ts\(\d+,\d+\): error TS\d+/g), m => m[0]);
      expect({ threads, errors, exitCode }).toEqual({
        threads,
        errors: [...expected],
        exitCode: expected.length ? 1 : 0,
      });
    }
  },
  90_000,
);
