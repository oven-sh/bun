import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

// With two candidates, `resolveCall` runs `chooseOverload` for the subtype relation and then for the assignable one.
// Each `inferTypeArguments` checks the argument again, and `checkObjectLiteral` creates a new type every time. So what
// the first inference cached for its literal isn't found by the second one. `M` resolves its conditional type to
// `never` while `S[K]` is being inferred, so the generic candidate fails in the subtype pass.
const M = "{ [K in keyof S]: { q: S[K]; r: () => S[K] extends number ? number : never } }";
const overloads = `declare function f(x: string): void;\ndeclare function f<S>(o: ${M}): S;`;

// The errors are those of tsc 7.0.2.
const cases: Record<string, [text: string, errors: string[]]> = {
  "call.ts": [`${overloads}\nf({ x: { q: 1, r: () => 1 } });`, []],
  "result.ts": [
    `${overloads}\nconst r = f({ x: { q: 1, r: () => 1 } });\nconst t: { a: 1 } = r;`,
    ["(4,7): error TS2741: Property 'a' is missing in type '{ x: number; }' but required in type '{ a: 1; }'."],
  ],
  // The subtype pass still rejects the generic candidate.
  "fallback.ts": [
    `${overloads}\ndeclare function f(o: unknown): "fallback";\nconst r = f({ x: { q: 1, r: () => 1 } });\nconst t: { a: 1 } = r;`,
    ["(5,7): error TS2322: Type 'string' is not assignable to type '{ a: 1; }'."],
  ],
  "block-body.ts": [`${overloads}\nf({ x: { q: 1, r: () => { return 1; } } });`, []],
  "method.ts": [`${overloads}\nf({ x: { q: 1, r() { return 1; } } });`, []],
  "false-branch.ts": [
    `declare function f(x: string): void;\ndeclare function f<S>(o: { [K in keyof S]: { q: S[K]; r: () => S[K] extends number ? number : { bad: S[K] } } }): S;\nf({ x: { q: 1, r: () => 1 } });`,
    [],
  ],
  "keyof.ts": [
    `declare function f(x: string): void;\ndeclare function f<S>(o: { [K in keyof S]: { q: S[K]; r: () => keyof S[K] } }): S;\nconst r = f({ x: { q: { a: 1 }, r: () => "a" as const } });\nconst t: { z: 1 } = r;`,
    [
      "(4,7): error TS2741: Property 'z' is missing in type '{ x: { a: number; }; }' but required in type '{ z: 1; }'.",
    ],
  ],
  "new.ts": [
    `declare const C: { new (x: string): void; new <S>(o: ${M}): S };\nnew C({ x: { q: 1, r: () => 1 } });`,
    [],
  ],
  "member.ts": [
    `interface H { component(x: string): void; component<S>(o: ${M}): S }\ndeclare const Html: H;\nHtml.component({ x: { q: 1, r: () => 1 } });`,
    [],
  ],
  "nested-call.ts": [
    `${overloads}\ndeclare function id<T>(t: T): T;\nid(f({ x: { q: 1, r: () => 1 } }));\nconst z: { x: number } = f({ x: { q: 1, r: () => 1 } });`,
    [],
  ],
  "nested-mapped.ts": [
    `type Inner<T> = { [J in keyof T]: { q: T[J]; r: () => T[J] extends number ? number : never } };\ndeclare function f(x: string): void;\ndeclare function f<S>(o: { [K in keyof S]: Inner<S[K]> }): S;\nconst r = f({ x: { y: { q: 1, r: () => 1 } } });\nconst t: { z: 1 } = r;`,
    [
      "(5,7): error TS2741: Property 'z' is missing in type '{ x: { y: number; }; }' but required in type '{ z: 1; }'.",
    ],
  ],
  "spread.ts": [
    `${overloads}\ndeclare const e: { z: { q: number; r: () => number } };\ndeclare const e0: {};\nconst r = f({ ...e, x: { ...e0, q: 1, r: () => 1 } });`,
    [],
  ],
  // The type that the call returns is the one of the second pass.
  "after-the-call.ts": [
    `type M<S> = ${M};\ndeclare function f(x: string): void;\ndeclare function f<S>(o: M<S>): M<S>;\nconst r = f({ x: { q: 1, r: () => 1 } });\nconst s: string = r.x.r();`,
    ["(5,7): error TS2322: Type 'number' is not assignable to type 'string'."],
  ],
  // A context-sensitive argument makes `chooseOverload` infer twice in one pass.
  "callback.ts": [
    `declare function f(x: string, cb: (s: string) => void): void;\ndeclare function f<S>(o: ${M}, cb: (s: S) => void): S;\nconst r = f({ x: { q: 1, r: () => 1 } }, s => {});\nconst t: { a: 1 } = r;`,
    ["(4,7): error TS2741: Property 'a' is missing in type '{ x: number; }' but required in type '{ a: 1; }'."],
  ],
  "callback-that-fails.ts": [
    `declare function f(x: string, cb: (s: string) => void): void;\ndeclare function f<S>(o: { [K in keyof S]: { q: S[K]; r: () => S[K] extends number ? never : number } }, cb: (s: S) => void): S;\nconst r = f({ x: { q: 1, r: () => 1 } }, s => {});\nconst t: { a: 1 } = r;`,
    [
      "(3,35): error TS2769: No overload matches this call.",
      "(4,7): error TS2322: Type 'void' is not assignable to type '{ a: 1; }'.",
    ],
  ],
  // The construct signatures of a class have the same type parameters, and each one infers from a new type.
  "constructors.ts": [
    `type M<S> = ${M};\ndeclare class C<S> {\n  constructor(x: string);\n  constructor(o: M<S>);\n  constructor(o: M<S>, extra?: number);\n  constructor(o: unknown, extra?: string);\n  s: S;\n}\nconst r = new C({ x: { q: 1, r: () => 1 } });\nconst t: { a: 1 } = r.s;`,
    ["(10,7): error TS2741: Property 'a' is missing in type '{ x: number; }' but required in type '{ a: 1; }'."],
  ],
  // Nothing is checked twice here, and tsc reports this one.
  "without-a-mapped-type.ts": [
    `declare function f(x: string): void;\ndeclare function f<S extends { x: unknown }>(o: { x: { q: S["x"]; r: () => S["x"] extends number ? number : never } }): S;\nf({ x: { q: 1, r: () => 1 } });`,
    ["(3,25): error TS2769: No overload matches this call."],
  ],
  "attributes.tsx": [
    `declare namespace JSX { interface Element {} interface IntrinsicElements {} }\ndeclare function G(p: { s: string }): JSX.Element;\ndeclare function G<S>(p: ${M}): JSX.Element;\ndeclare const e0: {};\nconst c = <G x={{ ...e0, q: 1, r: () => 1 }} />;`,
    [],
  ],
};

test.concurrent.each([1, 2, 8])("an argument is a new type in every inference, with %d threads", async threads => {
  const files: Record<string, string> = {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, jsx: "preserve", lib: ["esnext"], types: [] },
    }),
  };
  for (const [name, [text]] of Object.entries(cases)) {
    files[name] = `export {};\n${text}\n`;
  }
  using dir = tempDir("check-overloads-literal-twice", files);
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const found: Record<string, string[]> = {};
  for (const name of Object.keys(cases)) found[name] = [];
  // Each file starts with `export {}`, so a line here is one less than in the output.
  for (const [, name, line, rest] of stdout.matchAll(/^([\w.-]+)\((\d+)(,\d+\): error TS\d+: .*)$/gm)) {
    (found[name] ??= []).push(`(${Number(line) - 1}${rest}`);
  }
  expect(found).toEqual(Object.fromEntries(Object.entries(cases).map(([name, [, errors]]) => [name, errors])));
});
