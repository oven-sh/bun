// The default of a parameter calls the function whose return type is being inferred, so the enclosing call is resolved again before the parameter's type is assigned.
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

const apply = "declare function apply<T>(callback: (p: T) => T): T;\n";
const optional = "declare function apply<T>(callback: (p?: T) => T): T;\n";
const notSymbol = (file: string, line: number, type: string) =>
  `${file}(${line},7): error TS2322: Type '${type}' is not assignable to type 'symbol'.`;
const inReturn = (position: string, name: string) =>
  `${position}: error TS7023: '${name}' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.`;
const inFunction = (position: string) =>
  `${position}: error TS7024: Function implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.`;
const inInitializer = (position: string, name: string) =>
  `${position}: error TS7022: '${name}' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.`;

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, Record<string, string>, string[]]>([
  [
    "an arrow function",
    { "a.ts": apply + "const f = () => apply((p = f()) => p);\nconst s: symbol = f();\n" },
    [notSymbol("a.ts", 3, "T")],
  ],
  ["a function declaration", { "a.ts": apply + "function f() { return apply((p = f()) => p); }\n" }, []],
  ["a variable", { "a.ts": apply + "let x = apply((p = x) => p);\n" }, []],
  [
    "a function in an object",
    {
      "a.ts":
        "declare function apply<T>(o: { m: (p: T) => T }): T;\nconst f = () => apply({ m: (p = f()) => p });\nconst s: symbol = f();\n",
    },
    [notSymbol("a.ts", 3, "T")],
  ],
  [
    "a constructor",
    {
      "a.ts":
        "declare class A<T> { constructor(callback: (p: T) => T); t: T }\nconst f = () => new A((p = f().t) => p);\nconst s: symbol = f();\n",
    },
    [notSymbol("a.ts", 3, "A<T>")],
  ],
  [
    "a constrained type parameter",
    {
      "a.ts":
        "declare function apply<T extends string>(callback: (p: T) => T): T;\nconst f = () => apply((p = f()) => p);\nconst s: symbol = f;\n",
    },
    [notSymbol("a.ts", 3, "() => T")],
  ],
  [
    "an optional parameter",
    { "a.ts": optional + "const f = () => apply((p = f()) => p);\n" },
    [inFunction("a.ts(2,23)"), inInitializer("a.ts(2,24)", "p"), inReturn("a.ts(2,7)", "f")],
  ],
  [
    "a pattern",
    {
      "a.ts":
        "declare function apply<T>(callback: (p: { a: T }) => T): T;\nconst f = () => apply(({ a } = { a: f() }) => a);\n",
    },
    [inFunction("a.ts(2,23)"), inInitializer("a.ts(2,26)", "a"), inReturn("a.ts(2,7)", "f")],
  ],
  [
    "two files",
    {
      "a.ts": `import { f } from "./b";\nexport ${apply}export const g = () => apply((p = f()) => p);\n`,
      "b.ts": `import { g } from "./a";\nexport const f = () => g();\nconst s: symbol = f();\n`,
    },
    [notSymbol("b.ts", 3, "T")],
  ],
  [
    "a default that is no call",
    { "a.ts": apply + "const f = () => apply((p = 1) => p);\nconst s: symbol = f();\n" },
    [notSymbol("a.ts", 3, "unknown")],
  ],
])("%s", async (_, files, errors) => {
  using dir = tempDir("check-parameter-types-in-cycles", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).split("\n").filter(line => line.includes("error TS"));
  expect({ told: told.sort(), exitCode }).toEqual({ told: errors, exitCode: errors.length ? 1 : 0 });
});
