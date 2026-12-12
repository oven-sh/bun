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
    ["(4,7): error TS2741: Property 'z' is missing in type '{ x: { a: number; }; }' but required in type '{ z: 1; }'."],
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
    ["(5,7): error TS2741: Property 'z' is missing in type '{ x: { y: number; }; }' but required in type '{ z: 1; }'."],
  ],
  "spread.ts": [
    `${overloads}\ndeclare const e: { z: { q: number; r: () => number } };\ndeclare const e0: {};\nconst r = f({ ...e, x: { ...e0, q: 1, r: () => 1 } });`,
    [],
  ],
  // A generic operand isn't spread. The members beside it are a type of their own.
  "generic-spread.ts": [
    `${overloads}\nfunction g<T extends {}, U extends {}>(t: T, u: U) {\n  f({ ...t, x: { ...u, q: 1, r: () => 1 } });\n}`,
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
  // The callback is checked with the context of the second inference, and the call in it once for all.
  "callback-in-the-literal.ts": [
    `type M<S> = { [K in keyof S]: { q: S[K]; r: () => S[K] extends number ? never : number } };\ndeclare function id<T>(t: T): T;\ndeclare function f(x: string): void;\ndeclare function f<S>(o: { z: (a: number) => number; m: M<S> }): S;\nconst r = f({ z: a => id(a), m: { x: { q: 1, r: () => 1 } } });\nconst t: { a: 1 } = r;`,
    [
      "(5,55): error TS2769: No overload matches this call.",
      "(6,7): error TS2322: Type 'void' is not assignable to type '{ a: 1; }'.",
    ],
  ],
  // The construct signatures of a class have the same type parameters, and each one infers from a new type.
  "constructors.ts": [
    `type M<S> = ${M};\ndeclare class C<S> {\n  constructor(x: string);\n  constructor(o: M<S>);\n  constructor(o: M<S>, extra?: number);\n  constructor(o: unknown, extra?: string);\n  s: S;\n}\nconst r = new C({ x: { q: 1, r: () => 1 } });\nconst t: { a: 1 } = r.s;`,
    ["(10,7): error TS2741: Property 'a' is missing in type '{ x: number; }' but required in type '{ a: 1; }'."],
  ],
  // The 66th construct signature is chosen in the subtype pass, with a type that the 65th has not inferred from.
  "many-constructors.ts": [
    `type M<S> = ${M};\ndeclare class C<S> {\n${Array.from({ length: 64 }, (_, i) => `  constructor(x: string, e?: "k${i}");`).join("\n")}\n  constructor(o: M<S>);\n  constructor(o: M<S>, extra?: number);\n  constructor(o: unknown, extra?: string);\n  s: S;\n}\nconst r = new C({ x: { q: 1, r: () => 1 } });\nconst t: { a: 1 } = r.s;`,
    ["(73,7): error TS2741: Property 'a' is missing in type '{ x: number; }' but required in type '{ a: 1; }'."],
  ],
  // A signature with a literal type comes before those of other declarations, so a signature of another type stands
  // between the two of the class.
  "constructors-apart.ts": [
    `type M<S> = ${M};\ninterface Other { other: true }\ndeclare class C<S> {\n  constructor(o: M<S>, kind: "a", z: string);\n  constructor(o: M<S>, n: unknown, z: unknown);\n  s: S;\n}\ndeclare const X: {\n  new (x: string, kind: "z", z: string): Other;\n  new <T extends object>(x: T, n: number, z: number): Other;\n} & typeof C;\nconst r = new X({ x: { q: 1, r: () => 1 } }, 0 as any, 5);\nconst t: { a: 1 } = r;`,
    ["(13,7): error TS2741: Property 'a' is missing in type 'C<{ x: number; }>' but required in type '{ a: 1; }'."],
  ],
  // A union has the type of the earlier inference first: the second one of the subtype pass, then the assignable pass.
  "constructors-in-a-union.ts": [
    `declare class C<S, U> {\n  constructor(o: { w: S } & { w: { kk: [unknown, unknown] } }, cb: (s: S) => U, n: number);\n  constructor(o: { w: S }, cb: (s: S) => number, n: unknown);\n  s: S;\n  u: U;\n}\ndeclare function either<A, B>(a: A, b: B): A | B;\nconst r = new C({ w: { kk: [1, 2] } }, s => s, 0 as any);\nconst e: number = either(r.s, r.u);`,
    ["(9,7): error TS2322: Type '{ kk: number[]; } | { kk: [number, number]; }' is not assignable to type 'number'."],
  ],
  // A spread of a union creates two types in each inference. Both types of one inference come before those of the next.
  "spreads-in-a-union.ts": [
    `declare class C<S, U> {\n  constructor(o: { w: S } & { w: { kk: [unknown, unknown] } }, cb: (s: S) => U, n: number);\n  constructor(o: { w: S }, cb: (s: S) => number, n: unknown);\n  s: S;\n  u: U;\n}\ndeclare function either<A, B>(a: A, b: B): A | B;\ndeclare const ab: { a: 1 } | { b: 2 };\nconst r = new C({ w: { ...ab, kk: [1, 2] } }, s => s, 0 as any);\nconst e: number = either(r.s, r.u);`,
    [
      "(10,7): error TS2322: Type '{ a: 1; kk: number[]; } | { b: 2; kk: number[]; } | { a: 1; kk: [number, number]; } | { b: 2; kk: [number, number]; }' is not assignable to type 'number'.",
    ],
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
  "generic-attributes.tsx": [
    `declare namespace JSX { interface Element {} interface IntrinsicElements {} }\ndeclare function G(p: { s: string }): JSX.Element;\ndeclare function G<S>(p: ${M}): JSX.Element;\nfunction g<T extends {}, U extends {}>(t: T, u: U) {\n  return <G {...t} x={{ ...u, q: 1, r: () => 1 }} />;\n}`,
    [],
  ],
  // Another file asks for the result of the call, on another thread.
  "exported.ts": [
    `export type M<S> = ${M};\nexport declare function f(x: string): void;\nexport declare function f<S>(o: M<S>): M<S>;\nexport const r = f({ x: { q: 1, r: () => 1 }, y: { q: 2, r: () => 1 } });`,
    [],
  ],
  "imported.ts": [
    `import { r } from "./exported";\nconst s: string = r.x.r();`,
    ["(2,7): error TS2322: Type 'number' is not assignable to type 'string'."],
  ],
  // The same, and the other file asks while the call is still being resolved.
  "exported-late.ts": [
    `export type M<S> = ${M};\nexport declare function f(x: string): void;\nexport declare function f<S>(o: M<S>): M<S>;\nexport declare function id<T>(t: T): T;\nexport const r = f({ x: { q: 1, r: () => 1 }, y: { q: [${Array.from({ length: 600 }, (_, i) => `id({ a: ${i}, b: [id("h${i}"), id(${i})] })`).join(", ")}].length, r: () => 1 } });`,
    [],
  ],
  "imported-early.ts": [
    `import { r } from "./exported-late";\nconst s: string = r.x.r();`,
    ["(2,7): error TS2322: Type 'number' is not assignable to type 'string'."],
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

// `getTypeWithSyntheticDefaultImportType` caches the type it makes for a module, so every inference gets the same one.
test("the type of import() is one type in every inference", async () => {
  using dir = tempDir("check-overloads-import-twice", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, module: "commonjs", esModuleInterop: true, target: "es2020" },
      files: ["main.ts"],
    }),
    "cjs.d.ts": `declare const x: { a: number };\nexport = x;\n`,
    "main.ts": `
declare function f<T>(a: Promise<T>, b: string): T;
declare function f<T>(a: Promise<T>, b: number): T;
declare function f2<T>(a: T, b: string): T;
declare function f2<T>(a: T, b: number): T;
declare function g<A, B>(a: A, b: B): A | B;
declare const anyv: any;
type Equals<X, Y> = (<G>() => G extends X ? 1 : 2) extends (<G>() => G extends Y ? 1 : 2) ? true : false;
async function main() {
  const x0 = await import("./cjs");
  const x1 = f(import("./cjs"), anyv);
  const u = g(x0, x1);
  const same: Equals<typeof u, typeof x0> = true;
  const x2 = f2(await import("./cjs"), anyv);
  const u2 = g(x0, x2);
  const same2: Equals<typeof u2, typeof x0> = true;
}
`,
  });
  const { stdout, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect(stdout.split("\n").filter(line => line.includes("error TS"))).toEqual([]);
  expect(exitCode).toBe(0);
});

// `addImplementationSuccessElaboration` infers for the implementation, which has the type parameters of the class.
test("the implementation of the overloads infers from a type of its own", async () => {
  using dir = tempDir("check-overloads-implementation", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "a.ts": `export {};
type M<S> = ${M};
class C<S> {
  constructor(o: M<S>, extra: string)
  constructor(o: M<S>, extra: string, more: number)
  constructor(o: M<S>, extra?: any, more?: any) {}
  s!: S
}
declare const D: { new (x: string, extra: string): void } & typeof C;
new D({ x: { q: 1, r: () => 1 } }, 5)
`,
  });
  const { stdout } = await run([bunExe(), "check", "--pretty", "--all"], String(dir), { ...bunEnv, NO_COLOR: "1" });
  expect(stdout).toContain("Argument of type 'number' is not assignable to parameter of type 'string'.");
  expect(stdout).toContain("note: The call would have succeeded against this implementation");
});
