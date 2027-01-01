import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(text: string) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  const files = { "a.ts": text, "tsconfig.json": JSON.stringify({ compilerOptions }) };
  using dir = tempDir("check-no-infer-around-arguments", files);
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from((stdout + stderr).matchAll(/a\.ts\((\d+,\d+)\): error (.*)/g), m => `${m[1]} ${m[2]}`);
  return { errors, exitCode: exitCode === 0 ? 0 : 1 };
}

const make = "declare function make<T = { d: 1 }>(): T;\n";

// An argument's contextual type keeps `NoInfer`, so it's also what a call in that argument infers from.
test.concurrent.each([
  [
    "a call whose type parameter has a default",
    make + 'declare function f<T, U = any>(p: NoInfer<U[]>, q: T): U[];\nexport const x = f(make(), "a");\n',
    [],
  ],
  [
    "a call in an argument of a constructor",
    make +
      "declare class C<U = any> {\n  constructor(p: NoInfer<U[]>, q?: U);\n}\nexport const x = new C(make(), 1);\n",
    [],
  ],
  [
    "a call of the same function",
    'declare function f<T, U extends T[]>(p: U, q: NoInfer<U>): T;\nexport const x = f([1], f(["a"], ["b"]));\n',
    ["2,28 TS2322: Type 'string' is not assignable to type 'never[]'."],
  ],
  [
    "the type of a parameter",
    'declare function f<T, U extends T[]>(p: U, q: NoInfer<U>): T;\nexport const x: { p: 1 } = f([1], f("a", 1));\n',
    [
      "2,31 TS2322: Type 'number' is not assignable to type '{ p: 1; }'.",
      "2,37 TS2345: Argument of type 'string' is not assignable to parameter of type 'NoInfer<{ p: 1; }[]>[]'.",
    ],
  ],
  [
    "a method of an object literal",
    "type Handlers<S> = { [K in keyof S]?: (s: S[K]) => void };\ndeclare function f<T>(p: T, q: NoInfer<Handlers<T>>): void;\nf(null! as (x: string) => string, { on(e) { e.length; } });\n",
    ["3,40 TS7006: Parameter 'e' implicitly has an 'any' type."],
  ],
  [
    "literals and callbacks",
    `declare function f<T>(p: T, q: NoInfer<T>): T;
declare function id<T>(x: T): T;
type Shape = { kind: "a"; x: number } | { kind: "b"; y: string };
export const a = f(null! as "a" | "b", id("a"));
export const b = f(null! as Shape, { kind: "a", x: 1 });
export const c = f(null! as Shape, id({ kind: "b", y: "" }));
export const d = f((x: number) => x, x => x.toFixed().length);
export const e = f("a", "b");
`,
    [`8,25 TS2345: Argument of type '"b"' is not assignable to parameter of type '"a"'.`],
  ],
] as [string, string, string[]][])("NoInfer around %s", async (_title, text, errors) => {
  expect(await check(text)).toEqual({ errors, exitCode: errors.length ? 1 : 0 });
});
