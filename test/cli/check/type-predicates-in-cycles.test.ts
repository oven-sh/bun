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
  // `getTypePredicateOfSignature` doesn't search the body of a function whose return type is known and isn't `boolean`.
  // In the first case it isn't known in TypeScript 7.1, which checks the operand of the `return` in `loop` before it
  // resolves the return type of `loop`. The operand leads to the statement in `find`, the body of `loop` is searched,
  // and that asks for the return type of `find` again. TypeScript 7.0.2 resolves the return type first and reports
  // nothing.
  [
    "the function never returns, which isn't known before the statement",
    {
      "a.ts": `export function loop(n: any) { return loop(find(n)); }
export function find(n: any) { loop(n); return [n]; }
export const list: any[] = find(1);
`,
    },
    ["a.ts(2,17): error TS7023"],
  ],
  [
    "the function in a condition never returns",
    {
      "a.ts": `export function loop(n: any) { return loop(find(n)); }
export function find(n: any) { if (loop(n)) return loop(1); return { n }; }
export const { n } = find(1);
`,
    },
    [],
  ],
  [
    "the function never returns, and a default leads to the condition",
    {
      "a.ts": `interface Item { next: Item }
export function first(item: Item = find(1)) { return find(); }
export function find(n = last(n)) { if (loop(n)) return loop(); return { n }; }
export function last(item = {}): ReturnType<typeof first> { return null!; }
export function loop(n?: any) { return loop(first()); }
`,
    },
    [
      "a.ts(2,17): error TS7023",
      "a.ts(3,17): error TS7023",
      "a.ts(3,22): error TS7022",
      "a.ts(3,31): error TS2372",
      "a.ts(4,34): error TS2577",
    ],
  ],
  // A return type is known once a check has asked for it. `tsc --singleThreaded` checks `b.ts` first, then `c.ts` and
  // `a.ts`, and prints this. With four checkers it prints nothing. The check of `b.ts` gets to the statement from the
  // operand of the `return`, as in one file. The check of `c.ts` asks for the return type of `loop` at the statement,
  // before it walks back to it. On more than one thread it begins first, because `c.ts` has that many types.
  [
    "the function never returns, which only the check of a later file knows before the statement",
    {
      "a.ts": `import { find } from "./c";
export const list: any[] = find(1);
`,
      "b.ts": `import { find } from "./c";
export function loop(n: any) { return loop(find(n)); }
`,
      "c.ts": `import { loop } from "./b";
export function find(n: any) { loop(n); return [n]; }
export type Zeros = [${"0, ".repeat(2000)}];
`,
    },
    ["c.ts(2,17): error TS7023"],
  ],
  // Here `e.ts` is checked first, and it asks for the return type of `loop`. So the body of `loop` isn't searched.
  [
    "the function never returns, which the check of an earlier file knows before the statement",
    {
      "a.ts": `import { find } from "./c";
export const list: any[] = find(1);
`,
      "b.ts": `import { find } from "./c";
import "./e";
export function loop(n: any) { return loop(find(n)); }
`,
      "c.ts": `import { loop } from "./b";
export function find(n: any) { loop(n); return [n]; }
export type Zeros = [${"0, ".repeat(2000)}];
`,
      "e.ts": `import { loop } from "./b";
export const never = () => loop(1);
`,
    },
    [],
  ],
  // `true | false` is `boolean`.
  [
    "the function returns true or false",
    {
      "a.ts": `export function check(x: string, c: boolean) { if (typeof x === "string") throw 1; return c ? true : false; }
export const result = check("", true);
export const guard: (x: string, c: boolean) => x is never = check;
`,
    },
    [],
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
