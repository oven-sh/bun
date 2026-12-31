// A signature isn't assignable to one with fewer parameters, unless the rest of its parameters accept `void`. So a
// comparison resolves the type of the last required parameter, and of a rest parameter, even if it compares no parameters.
// Then it resolves the types of the parameters one after another, until two of them aren't related. The errors are those
// of TypeScript 7.0.2.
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

const inAnnotation = (position: string, name: string) =>
  `${position}: error TS2502: '${name}' is referenced directly or indirectly in its own type annotation.`;
const inAlias = (position: string) => `${position}: error TS2456: Type alias 'C' circularly references itself.`;

test.concurrent.each<[string, Record<string, string>, string[]]>([
  [
    "a function type",
    { "a.ts": "type F = (x: C) => 1;\ntype C = Exclude<F, () => 1>;\n" },
    [inAnnotation("a.ts(1,11)", "x"), inAlias("a.ts(2,6)")],
  ],
  [
    "a function type in an alias",
    { "a.ts": "type C = ((x: C) => void) extends (() => 1) ? 1 : 2;\n" },
    [inAnnotation("a.ts(1,12)", "x"), inAlias("a.ts(1,6)")],
  ],
  [
    "a constructor type",
    { "a.ts": "type F = new (x: C) => { a: 1 };\ntype C = F extends new () => 1 ? 1 : 2;\n" },
    [inAnnotation("a.ts(1,15)", "x"), inAlias("a.ts(2,6)")],
  ],
  [
    "a method of an interface",
    { "a.ts": "interface A { m(x: A extends { m(): void } ? 1 : 2): void }\n" },
    [inAnnotation("a.ts(1,17)", "x")],
  ],
  [
    "a method of a class",
    { "a.ts": "class A { m(x: A extends { m(): void } ? 1 : 2): void {} }\n" },
    [inAnnotation("a.ts(1,13)", "x")],
  ],
  [
    "the constructor of an abstract class",
    {
      "a.ts": "abstract class A { constructor(x: C) {} }\ntype C = typeof A extends abstract new () => A ? 1 : 2;\n",
    },
    [inAnnotation("a.ts(1,32)", "x"), inAlias("a.ts(2,6)")],
  ],
  [
    "the last of two parameters",
    { "a.ts": "type F = (x: 1, y: C) => 1;\ntype C = F extends (x: 1) => 1 ? 1 : 2;\n" },
    [inAnnotation("a.ts(1,17)", "y"), inAlias("a.ts(2,6)")],
  ],
  [
    "a parameter before one that accepts void",
    { "a.ts": "type F = (x: C, y: void) => 1;\ntype C = F extends () => 1 ? 1 : 2;\n" },
    [inAnnotation("a.ts(1,11)", "x"), inAlias("a.ts(2,6)")],
  ],
  [
    "a rest parameter after a required one",
    { "a.ts": "type F = (x: 1, ...y: C[]) => 1;\ntype C = F extends () => 1 ? 1 : 2;\n" },
    [inAnnotation("a.ts(1,17)", "y"), inAlias("a.ts(2,6)")],
  ],
  [
    "a generic function type",
    {
      "a.ts": "type F<A> = (x: C<A>) => A;\ntype C<A> = F<A> extends () => A ? 1 : 2;\nexport declare const f: F<1>;\n",
    },
    [inAnnotation("a.ts(1,14)", "x"), "a.ts(1,17): error TS2315: Type 'C' is not generic.", inAlias("a.ts(2,6)")],
  ],
  [
    "two files",
    {
      "a.ts": 'import type { C } from "./b";\nexport type F = new (x: keyof F, ...y: Promise<C>[]) => { a: 1 };\n',
      "b.ts": 'import type { F } from "./a";\nexport type C = Exclude<F, new () => 1>;\n',
    },
    [inAnnotation("a.ts(2,34)", "y"), inAlias("b.ts(2,13)")],
  ],
  [
    "a function",
    { "a.ts": "declare function f(x: Exclude<typeof f, () => void>): 1;\n" },
    [inAnnotation("a.ts(1,20)", "x")],
  ],
  [
    "two parameters",
    { "a.ts": "type F = (x: F extends (a: 0, b: 1) => 1 ? 1 : 2, y: F extends (a: 0, b: 1) => 1 ? 1 : 2) => 1;\n" },
    [inAnnotation("a.ts(1,11)", "x"), inAnnotation("a.ts(1,51)", "y")],
  ],
  [
    "two parameters of an interface",
    {
      "a.ts":
        "interface A { (x: A extends (a: any, b: any) => 1 ? A : 1, y: A extends (a: 1, b: 1) => 1 ? 0 : 1): 1 }\n",
    },
    [inAnnotation("a.ts(1,16)", "x"), inAnnotation("a.ts(1,60)", "y")],
  ],
  [
    "an interface and a function",
    {
      "a.ts":
        "interface A { (x: typeof f extends (a: 0, b: any, c: unknown) => 1 ? typeof f : 0, y: A extends (a: unknown, b: typeof f) => any ? A : 2): A }\ndeclare function f(x: ((a?: typeof f, ...b: [1, 2]) => 1) extends A ? 1 : 2, y: A extends (a: 0) => any ? A : 1): void;\n",
    },
    [inAnnotation("a.ts(1,84)", "y")],
  ],
  [
    "a method of a class that has a parameter of the type of the class",
    {
      "a.ts":
        "interface A { m(x: 0, ...y: [1, ...2[]]): void }\ndeclare class B { constructor(x: D); m(x: typeof B | 0, y: C extends A['m'] ? C : 1): 1 }\ninterface C { (x: 0, y: Extract<C, (a: 0) => 1>, z: C extends B['m'] ? C : 2): 1 }\ntype D = B['m'] extends C ? B['m'] : 2;\n",
    },
    [inAnnotation("a.ts(3,50)", "z")],
  ],
  [
    "a parameter before a rest parameter",
    {
      "a.ts":
        "type C = F extends (x: string) => 1 ? 1 : 2;\ntype F = (x: F extends (x: 1) => void ? 1 : 2, ...y: C[]) => 1;\n",
    },
    [inAlias("a.ts(1,6)"), inAnnotation("a.ts(2,11)", "x"), inAnnotation("a.ts(2,48)", "y")],
  ],
  [
    "a parameter after a related one",
    { "a.ts": "type F = (x: 1, y: ((x: number) => void) extends F ? 1 : 2) => 1;\n" },
    [inAnnotation("a.ts(1,17)", "y")],
  ],
  [
    "a parameter after one that isn't related",
    { "a.ts": "type F = (x: 1, y: ((x: string) => void) extends F ? 1 : 2) => 1;\n" },
    [],
  ],
  [
    "a parameter before a required one",
    { "a.ts": "type F = (x: C, y: 1) => 1;\ntype C = F extends () => 1 ? 1 : 2;\n" },
    [],
  ],
  ["a property of an interface", { "a.ts": "type F = (x: I) => 1;\ninterface I { c: Exclude<F, () => 1> }\n" }, []],
])("%s", async (_, files, errors) => {
  using dir = tempDir("check-parameters-in-cycles", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  for (const threads of [1, 2, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
    const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const told = (stdout + stderr).split("\n").filter(line => line.includes("error TS"));
    expect({ told: told.sort(), exitCode }).toEqual({ told: errors, exitCode: errors.length ? 1 : 0 });
  }
});
