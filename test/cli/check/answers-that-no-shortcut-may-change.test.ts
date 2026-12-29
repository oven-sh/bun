// Runs alone: it judges by the processor seconds of a check.
import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { measureCommand, workRatio } from "../../aot/analysis-scaling/measure-check";
import { endChildren, longLimit, spawn } from "../children";

afterAll(endChildren);

const tsconfig = JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] }, include: ["*.ts"] });

async function check(source: string) {
  using dir = tempDir("check-answers-that-no-shortcut-may-change", { "tsconfig.json": tsconfig, "a.ts": source });
  await using proc = spawn({
    cmd: [bunExe(), "check", "--no-pretty"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text()]);
  return stdout + stderr;
}

const typeOfList = async (source: string) =>
  /Type '(.*)' is not assignable to type 'number'/.exec(await check("export {};\n" + source))?.[1];

test.each([
  [
    "a template literal type is a subtype of another",
    "class Holder { x = 1 }\ndeclare const a: Holder, p: `id-${string}`, q: `id-${number}`;\nconst n: number = [a, p, q];",
    "(Holder | `id-${string}`)[]",
  ],
  [
    "a template literal type has what the class asks for",
    "class Long { readonly length: number = 0 }\ndeclare const l: Long, p: `id-${string}`;\nconst n: number = [l, p];",
    "Long[]",
  ],
  [
    "a mapped text is a subtype of another",
    "class Holder { x = 1 }\ndeclare const a: Holder, p: Uppercase<string>, q: Uppercase<`id-${string}`>;\nconst n: number = [a, p, q];",
    "(Holder | Uppercase<string>)[]",
  ],
  [
    "texts and numbers beside a class stay",
    'class Holder { x = 1 }\ndeclare const a: Holder, p: "one", q: 2;\nconst n: number = [a, p, q];',
    '("one" | 2 | Holder)[]',
  ],
])("beside a class, %s", async (_, source, expected) => {
  expect(await typeOfList(source)).toBe(expected);
});

async function errorsOf(source: string) {
  const output = await check("export {};\n" + source);
  const errors = Array.from(output.matchAll(/^a\.ts.*?: error (.*)/gm), match => match[1]);
  expect(output).toContain(errors.length ? `Found ${errors.length} error` : "No type errors");
  return errors;
}

test.concurrent("a mapped type filters the keys of objects whose properties have the same types", async () => {
  expect(
    await errorsOf(`declare function fields<const F>(fields: F): F;
      declare const optional: { isOptional: true; a: 1 }, required: { isOptional: false };
      type Optional<F> = { [K in keyof F]: F[K] extends { isOptional: true } ? K : never }[keyof F];
      type Marked<F> = { [K in keyof F]: F[K] extends { isOptional: true } ? "?" : K }[keyof F];
      const first = fields({ a: optional, b: required }), second = fields({ a: required, b: optional, c: optional });
      type Is<A, B> = [A, B] extends [B, A] ? true : false;
      const answers: number = null! as [
        Is<Optional<typeof first>, "a">,
        Is<Optional<typeof second>, "b" | "c">,
        Is<Marked<typeof first>, "?" | "b">,
        Is<Marked<typeof second>, "?" | "a">,
      ];`),
  ).toEqual([`TS2322: Type '[true, true, true, true]' is not assignable to type 'number'.`]);
});

test.concurrent("mapped types over the keys of one type have their own modifiers and templates", async () => {
  expect(
    await errorsOf(`interface Source { z: 1; readonly a?: 2 }
      const same: number = null! as { [K in keyof Source]: Source[K] };
      const keys: number = null! as { [K in keyof Source]: K };
      const required: number = null! as { [K in keyof Source]-?: Source[K] };
      const mutable: number = null! as { -readonly [K in keyof Source]: K };`),
  ).toEqual(
    [
      `{ z: 1; readonly a?: 2 | undefined; }`,
      `{ z: "z"; readonly a?: "a" | undefined; }`,
      `{ z: 1; readonly a: 2; }`,
      `{ z: "z"; a?: "a" | undefined; }`,
    ].map(type => `TS2322: Type '${type}' is not assignable to type 'number'.`),
  );
});

test.concurrent.each([
  ["m(t: T[]): T", true],
  ["m(t: T[]): U", false],
  ["m(u: U[]): T", false],
  ["m(t: T): { u: U }", false],
  ["m(each: (u: U) => T): T", false],
  ["m(this: U, t: T): T", false],
  ["m(t: unknown): t is U", false],
  ["m(t: T): T; m(): U", false],
])("two instantiations of the method %s of a merged interface, which differ in U", async (method, areRelated) => {
  expect(
    await errorsOf(`interface Base<T, U> { ${method} }
      interface Base<T, U> {}
      interface Derived<T> extends Base<T, 1> { own: T }
      declare const derived: Derived<"t">;
      const wider: Base<string, 1> = derived;
      const other: Base<"t", 2> = derived;`),
  ).toEqual(areRelated ? [] : [`TS2322: Type 'Derived<"t">' is not assignable to type 'Base<"t", 2>'.`]);
});

const rows = (count: number, from: number) =>
  Array.from({ length: count }, (_, index) => `  if (c()) v = ${from + index};\n`).join("");
const aroundLoop = (above: number, below: number) =>
  `export {};\ndeclare function c(): boolean;\nfunction f(x: { a: number }) {\n  let v = 0;\n${rows(above, 1)}  while (c()) {}\n  x;\n${rows(below, 5000)}  x;\n}\n`;

test(
  "a reference below a loop ends its walk where the reference above left its type",
  async () => {
    expect({
      together: (await check(aroundLoop(1400, 800))).includes("TS2563"),
      below: (await check(aroundLoop(1400, 2005))).includes("TS2563"),
    }).toEqual({ together: false, below: true });
  },
  longLimit,
);

const stores = (count: number, target: string) =>
  Array.from({ length: count }, (_, index) => `  ${target} = ${index};\n`).join("");
const typesHeldAgainstNever = async (source: string) =>
  Array.from(
    (
      await check(
        'export {};\nconst K = "a";\ndeclare const p: string;\ndeclare function any(): boolean;\n' +
          "type T = { a: number; [k: string]: number };\ndeclare const o: T;\n" +
          source,
      )
    ).matchAll(/Type '(.*)' is not assignable to type 'never'/g),
    match => match[1],
  );

test.each<[string, (count: number) => string, string[]]>([
  [
    "it was given a value",
    count => `let u: T | undefined;\nu = { a: 1 };\n${stores(count, "u[K]")}const r: never = u;\n`,
    ["T"],
  ],
  [
    "it was tested",
    count =>
      `function f(v: T | undefined) {\n  if (!v) return;\n${stores(count, "v[p]")}${stores(count, "v[K]")}  const r: never = v;\n}\n`,
    ["T"],
  ],
  [
    "it is stored to in between",
    count =>
      `let u: T | undefined = any() ? { a: 1 } : undefined;\nif (u) {\n${stores(count, "u[K]")}  const r1: never = u;\n  u = undefined;\n` +
      `${stores(count, "o[K]")}  const r2: never = u;\n  u = { a: 2 };\n${stores(count, "u[p]")}  const r3: never = u;\n}\n`,
    ["T", "undefined", "T"],
  ],
  [
    "a for-in runs over a member of it that may be missing",
    count =>
      `function f(v: { a?: object; [k: string]: unknown } | null) {\n  for (const k in v?.a) {\n${stores(count, "v[K]")}${stores(count, "v[p]")}    const r1: never = v;\n  }\n  const r2: never = v;\n}\n`,
    [
      "{ [k: string]: unknown; a?: object | undefined; }",
      "{ [k: string]: unknown; a?: object | undefined; } | null",
      "null",
    ],
  ],
  [
    "it is added to in between",
    count =>
      `function f() {\n  let c: number | string = 0;\n  c += 1;\n${stores(count, "o[K]")}  c += 1;\n${stores(count, "o[p]")}  c++;\n  const r: never = c;\n}\n`,
    ["number"],
  ],
  [
    "a member of it is read behind them",
    count =>
      `function f(v: { a: number | string; [k: string]: number | string }) {\n  v.a = 1;\n${stores(count, "v[p]")}  const r1: never = v.a;\n  v[K] = "s";\n` +
      `${stores(count, "o[p]")}  const r2: never = v.a;\n  const r3: never = v;\n}\n`,
    ["number", "string", "{ [k: string]: string | number; a: string | number; }"],
  ],
])(
  "behind many stores under keys a name has the type that it has behind one, where %s",
  async (_, source, expected) => {
    expect({
      behindOne: await typesHeldAgainstNever(source(1)),
      behindMany: await typesHeldAgainstNever(source(100)),
    }).toEqual({
      behindOne: expected,
      behindMany: expected,
    });
  },
);

test.each([
  ["a written name stands in front of a constant key", "class C { a() {} [K]() {} }", 2],
  ["a constant key stands in front of a written name", "class C { [K]() {} a() {} }", 2],
  ["a written name stands between two constant keys", "class C { [K]() {} a() {} [K]() {} }", 3],
  ["all three stand under one constant key", "class C { [K]() {} [K]() {} [K]() {} }", 3],
  ["two are static and two are not", "class C { static [K]() {} [K]() {} static [K]() {} [K]() {} }", 4],
  ["another key stands between them", "class C { [K]() {} [L]() {} [K]() {} [L]() {} }", 4],
])("every function with a body under one name is called a duplicate, where %s", async (_, source, count) => {
  const printed = await check(`export {};\nconst K = "a";\nconst L = "b";\n${source}\n`);
  expect(printed.match(/error TS2393/g)?.length).toBe(count);
});

test.each([
  ["two of a function", "function f<T, T>() {}", 1],
  ["the first and the third of a class", "class C<T, U, T> { x!: T; y!: U }", 1],
  ["three of a type alias", "type A<T, T, T> = T;", 2],
  ["none: interfaces that merge name theirs alike", "interface I<T> { a: T }\ninterface I<T> { b: T }", 0],
  ["none: a function inside another names its own", "function f<T>() { return function g<T>() {}; }", 0],
])("type parameters of one list under one name are duplicates: %s", async (_, source, count) => {
  const printed = await check(`export {};\n${source}\n`);
  expect(printed.match(/error TS2300/g)?.length ?? 0).toBe(count);
});

const named = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => `N${from + index}`);
const intersectionOf = async (members: string[]) =>
  /Type '(.*)' is not assignable to type 'never'/.exec(
    await check(
      "export {};\n" +
        named(0, 24)
          .map((name, index) => `type ${name} = { m${index}: ${index} };\n`)
          .join("") +
        `declare const v: ${members.join(" & ")};\nconst n: never = v;\n`,
    ),
  )?.[1];

test.each([
  ["among the first few", [...named(0, 3), "N1", "N0"], named(0, 3)],
  ["behind sixteen, of one in front of them", [...named(0, 17), "N0", "N15"], named(0, 17)],
  ["behind sixteen, of one behind them", [...named(0, 20), "N16", "N19", "N17"], named(0, 20)],
  ["of all twenty, backwards", [...named(0, 20), ...named(0, 20).reverse()], named(0, 20)],
  [
    "of a member of a long one that is intersected again",
    [`(${named(0, 20).join(" & ")})`, "N3", "N20", "N19"],
    named(0, 21),
  ],
  [
    "in a short one behind a long one",
    [`(${named(0, 3).join(" & ")})`, `(${named(2, 21).join(" & ")})`, "N1"],
    named(0, 21),
  ],
])("an intersection holds each member once, with a repeat %s", async (_, members, expected) => {
  expect(await intersectionOf(members)).toBe(expected.join(" & "));
});

const linesOf = (count: number, write: (index: number) => string) =>
  Array.from({ length: count }, (_, index) => `  ${write(index)}\n`).join("");
const isTooLarge = async (body: string) =>
  (await check(`export {};\nfunction f(p: number) {\n  let t = 0;\n${body}  return t;\n}\n`)).includes("TS2563");

test.each<[string, number, (count: number) => string]>([
  ["tests in a row", 667, count => linesOf(count, index => `if (p === ${index}) t++;`)],
  ["switches in a row", 667, count => linesOf(count, index => `switch (p) { case ${index}: t++; }`)],
  ["sums of an and in a row", 2000, count => linesOf(count, index => `t += p && ${index};`)],
  [
    "one chain of else ifs",
    1996,
    count => "  if (p === -1) t++;\n" + linesOf(count, index => `else if (p === ${index}) t++;`),
  ],
])(
  "a function is too large for control flow analysis from the size on at which it is for TypeScript: %s",
  async (_, first, body) => {
    expect({ below: await isTooLarge(body(first - 1)), at: await isTooLarge(body(first)) }).toEqual({
      below: false,
      at: true,
    });
  },
  longLimit,
);

async function codesOf(source: string) {
  const output = await check(`export {};\n${source}\nconst checkedToTheEnd: string = 1;\n`);
  const codes = Array.from(output.matchAll(/error TS(\d+)/g), match => Number(match[1]));
  expect(codes.pop()).toBe(2322);
  return codes;
}

test.concurrent.each<[string, string, number[]]>([
  ["in its body", "for (const k in list) list[k];", []],
  ["in a function in its body", "for (const k in list) () => list[k];", []],
  ["in a parameter's default in its body", "for (const k in list) (function ({ p = list[k] }) {});", []],
  ["in a field in its body", "for (const k in list) (class { f = list[k] });", []],
  ["in a method's key in its body", "for (const k in list) ({ [list[k]]() {} });", []],
  ["in an enum in its body", "for (const k in list) { enum E { A = list[k] } }", []],
  ["behind it", "for (var k in list) {}\n() => list[k];", [7015]],
  ["of another loop", 'for (const k of ["0"]) list[k];', [7015]],
])("the key of a for-in over an array indexes an array only inside the loop: %s", async (_, source, expected) => {
  expect(await codesOf("declare const list: number[];\n" + source)).toEqual(expected);
});

test.concurrent.each<[string, string, string]>([
  ["a name", "x = 1 + 1;", "number"],
  ["a name in parentheses", "(x) = 1 << 1;", "number"],
  ["a name that is asserted", "x! = 1 * 1;", "number"],
  ["an element of a pattern", "[x] = ([1] as any) + 1;", "number"],
  ["a property of a pattern", "({ x } = ({} as any) + 1);", "number"],
  ["an element's default", "[x = 1 + 1] = [1 as const];", "number"],
  ["no arithmetic", "x = 1;", "1"],
])("assigning the result of arithmetic widens a literal type: %s", async (_, source, expected) => {
  expect(await typesHeldAgainstNever(`let x: 0 | 1 = 0;\n${source}\nconst r: never = x;\n`)).toEqual([expected]);
});

test.concurrent.each<[string, string, number[]]>([
  ["behind its statement", "const a = 1;\nconst enum E { A = a }", []],
  ["behind a statement of two", "const a = 1, b = a + 1;\nconst enum E { A = b }", []],
  ["in the body of its loop", "for (const a = 1; ; ) { const enum E { A = a } }", []],
  ["in front of its statement", "const enum E { A = a }\nconst a = 1;", [2448, 2454, 2474]],
  ["in its own initializer", "const a: number = a;", [2448, 2454]],
  ["in what its for-of iterates over", "declare function f(p: unknown): 1[];\nfor (const a of f(a)) {}", [7022, 2448]],
  ["in what its for-in iterates over", "declare function f(p: unknown): {};\nfor (const a in f(a)) {}", [7022, 2448]],
])("a constant has a value only from its declaration on: %s", async (_, source, expected) => {
  expect(await codesOf(source)).toEqual(expected);
});

test.concurrent.each([
  ["they differ in it", 'Tagged<"a">, q: Tagged<"b">', '(Tagged<"a"> | Tagged<"b">)[]'],
  ["one is a subtype of the other", 'Tagged<"a">, q: Tagged<string>', "Tagged<string>[]"],
])("a type argument is a unit type behind a method, and %s", async (_, declared, expected) => {
  const tagged = "interface Tagged<T> { get(): T; tag: T }\n";
  expect(await typeOfList(`${tagged}declare const p: ${declared};\nconst n: number = [p, q];`)).toBe(expected);
});

test.concurrent.each<[string, string, number[]]>([
  [
    "type parameters from its context",
    "const f = (x => x) satisfies <T>(x: T) => T;\nconst n: number = f(1), s: string = f(1);",
    [2322],
  ],
  [
    "a this parameter from its context",
    "const f = (function (x) {}) satisfies (this: Date, x: 1) => void;\nf(1);",
    [2684],
  ],
  [
    "a type predicate from its body",
    "function f(x: 1 | 2) { return x === 1; }\ndeclare const v: 1 | 2;\nif (f(v)) { const one: 1 = v; }",
    [],
  ],
])("a signature has what its declaration doesn't spell out: %s", async (_, source, expected) => {
  expect(await codesOf(source)).toEqual(expected);
});

test.concurrent("a decorator that is accepted hides no error of the ones around it", async () => {
  const declared =
    "declare function good(value: undefined, context: {}): void;\ndeclare function bad(value: 1, context: {}): void;\n";
  expect(await codesOf(`${declared}class C { @bad @good @bad a = 1; @good b = 1; @good m() {} }`)).toEqual([
    1240, 1240, 1241,
  ]);
});

describe("types with hundreds of members", () => {
  const project = (source: string) => ({
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, jsx: "preserve", lib: ["es5"], types: [], skipLibCheck: true },
    }),
    "a.tsx": `declare namespace JSX { interface Element {} interface ElementChildrenAttribute { children: {} } }\n${source}`,
  });
  const command = [bunExe(), "check", "--no-pretty", "--all", "--threads=1"];
  const repeat = (count: number, item: (index: number) => string, separator = " ") =>
    Array.from({ length: count }, (_, index) => item(index)).join(separator);
  const optional = (count: number, type: string, name = "o") => repeat(count, i => `${name}${i}?: ${type};`);

  /** The type of each value that is assigned to `never`, and the code of every other error. */
  async function answers(source: string, otherFiles: Record<string, string> = {}) {
    using dir = tempDir("check-hundreds-of-members", { ...project(source), ...otherFiles });
    await using proc = spawn({ cmd: command, cwd: String(dir), env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const errors = stdout.matchAll(/error (TS\d+): (?:Type '(.*)' is not assignable to type 'never')?/g);
    const found = Array.from(errors, match => match[2] ?? match[1]);
    expect(exitCode, stdout + stderr).toBe(found.length === 0 ? 0 : 1);
    return found;
  }

  describe("a constraint that's distributed while one of its members is being reduced to never", () => {
    const cycle = `
type Pick1<P> = P extends Other ? string : string[];
interface Other { other: number }
type Conflict = { kind: "a" } & { kind: typeof kind };
const kind = inner(null!);
function inner<P extends Conflict | Other>(it: Pick1<P>) { return it.length; }`;
    const use = "function outer<P extends Conflict | Other>(it: Pick1<P>) { it.toUpperCase(); }";

    test.concurrent("isn't the answer for the use that began the reduction", async () => {
      expect(await answers(use + cycle)).toEqual([]);
    });

    test.concurrent("isn't the answer for a later use", async () => {
      const reduce = "declare const conflict: Conflict; conflict.kind;";
      expect(await answers(reduce, { "b.ts": use, "c.ts": cycle })).toEqual(["TS2339"]);
    });
  });

  describe("a contextual property that's too complex is reported at every use", () => {
    const types = `
type Digit = ${repeat(10, String, " | ")};
type Objects<K> = K extends string ? { [P in K]: 1 } : never;
type Many<Prefix extends string> = Objects<\`\${Prefix}\${Digit}\${Digit}\${0 | 1 | 2 | 3}\`>;
type Context = ({ [key: string]: Many<"a"> } & { [key: \`p\${string}\`]: Many<"b"> }) | { p: 1 };
declare function one(): 1;
`;
    const use = (index: number) => `const use${index}: Context = { p: one() };`;

    test.concurrent("in one file", async () => {
      expect(await answers(types + repeat(3, use, "\n"))).toEqual(["TS2590", "TS2590", "TS2590"]);
    });

    test.concurrent("in several files", async () => {
      const uses = { "b.ts": use(0), "c.ts": use(1), "d.ts": use(2) };
      expect(await answers(types, uses)).toEqual(["TS2590", "TS2590", "TS2590"]);
    });
  });

  const props = (count: number) => `
type Props =
  | { ${optional(count, "string")} link?: string; mode?: "a"; flag?: never; children?: never; on(it: 1): void }
  | { ${optional(count, "never")} link?: never; mode?: "b"; flag?: true; children?: never; on(it: 2): void }
  | { ${optional(count, "never")} link?: never; mode?: "c"; flag?: never; children: string; on(it: 3): void };
declare function Box(props: Props): JSX.Element;
declare let seen: never;
`;

  describe.each([2, 100])("with %d more members", count => {
    test.concurrent("each element is discriminated by its own attributes", async () => {
      const elements = `
<Box link="x" on={it => { seen = it }} />;
<Box mode="b" on={it => { seen = it }} />;
<Box mode="a" on={it => { seen = it }} />;
<Box flag on={it => { seen = it }} />;
<Box o1="x" on={it => { seen = it }} />;
<Box mode="c" on={it => { seen = it }}>text</Box>;
<Box on={it => {}} />;
Box({ mode: "b", on(it) { seen = it } });`;
      const once = ["1", "2", "1", "2", "1", "3", "TS7006", "2"];
      expect(await answers(props(count) + elements + elements)).toEqual([...once, ...once]);
    });

    test.concurrent.each([
      ["given", "given", "omitted", "given", "omitted"],
      ["omitted", "omitted", "given", "omitted", "given"],
    ])("a discriminant is only undefined where it's omitted, if it's %s at first", async (...uses) => {
      const source = `
declare function take(props:
  | { ${optional(count, "string")} key: string; on(it: 1): void }
  | { ${optional(count, "never")} key?: never; on(it: 2): void }): void;
declare let seen: never;
${uses.map(use => (use === "given" ? "take({ key: String(), on(it) {} });" : "take({ on(it) { seen = it } });")).join("\n")}`;
      expect(await answers(source)).toEqual(uses.map(use => (use === "given" ? "TS7006" : "2")));
    });

    test.concurrent("required and inherited properties are found among optional ones", async () => {
      const source = `
interface Wide<T> {
  ${optional(count, "string", "before")}
  first: number; between?: number; toString?: () => T; length?: T; last: number;
  ${optional(count, "string", "after")}
}
declare function infer<T>(wide: Wide<T>): T;
declare let seen: never, strings: Wide<string>, numbers: Wide<number>;
declare const callable: { (): void; first: 1; last: 1 };
strings = { first: 1, last: 1 };
strings = { first: 1 };
strings = { last: 1 };
strings = { first: 1, last: 1, after1: 1 };
numbers = { first: 1, last: 1 };
strings = callable;
seen = infer({ first: 1, last: 1 });`;
      expect(await answers(source)).toEqual(["TS2741", "TS2741", "TS2322", "TS2322", "TS2322", "string"]);
    });

    test.concurrent("a key finds every index signature that applies to it", async () => {
      const source = `
type Table = Record<${repeat(count, i => `\`o${i}(\${string})\``, " | ")}, 0> &
  { [key: \`ab\${string}\`]: 1 | 2 | 3 } & { [key: \`a\${string}\`]: 2 | 3 | 4 | 5 } &
  { [key: \`\${string}z\`]: 3 | 5 | 6 } & { [key: number]: 7 } & { [key: string]: 8 };
declare const table: Table;
declare let seen: never;
seen = table.abc;
seen = table.a;
seen = table.abz;
seen = table.xz;
seen = table["1"];
seen = table.x;
seen = table["o1(x)"];
seen = table[null! as \`abc\${number}\`];
seen = table[null! as \`a\${number}z\`];`;
      expect(await answers(source)).toEqual([
        "2 | 3",
        "2 | 3 | 4 | 5",
        "3",
        "3 | 5 | 6",
        "7",
        "8",
        "0",
        "2 | 3",
        "3 | 5",
      ]);
    });

    test.concurrent("a literal that a union has isn't inferred to its type parameter", async () => {
      const source = `
declare function pick<const T = "default">(it: T | ${repeat(count, i => `"o${i}"`, " | ")} | "z"): T;
declare let seen: never;
seen = pick(null! as "z" | "other");
seen = pick(null! as "o0" | "z" | 1);
seen = pick("z");`;
      expect(await answers(source)).toEqual(['"other"', "1", '"z"']);
    });
  });

  async function growth(small: string, large: string) {
    const measure = async (source: string) => {
      using dir = tempDir("check-hundreds-of-members", project(source));
      return await measureCommand(String(dir), command, longLimit);
    };
    const [from, to] = [await measure(small), await measure(large)];
    return workRatio(to, from);
  }

  describe.skipIf(isDebug || isASAN)("the cost of a use doesn't grow with", () => {
    test.each<[string, (count: number) => string]>([
      [
        "the discriminants that it omits",
        count => props(count) + repeat(3000, () => `<Box mode="a" link="x" on={() => {}} />;`, "\n"),
      ],
      [
        "the patterns that its key doesn't match",
        count =>
          `declare const table: Record<${repeat(count * 4, i => `\`o${i}(\${string})\``, " | ")}, 0>;\n` +
          repeat(10_000, i => `table["o1(${i})"];`, "\n"),
      ],
      [
        "the constraint that a conditional type distributes over",
        count =>
          `type Path = ${repeat(count, i => `"/o${i}/:id/"`, " | ")};\n` +
          "type Names<P> = P extends `${string}:${infer Name}/${infer Rest}` ? Name | Names<Rest> : never;\n" +
          "declare function get<T>(): <P extends Path>(path: P, names: Record<Names<P>, string>) => T;\n" +
          repeat(1000, i => `get<${i}>()("/o1/:id/", { id: "x" });`, "\n"),
      ],
    ])("%s", async (_, source) => {
      expect(await growth(source(10), source(400))).toBeLessThan(3);
    });
  });
});

test.concurrent.each([
  [
    "a literal keeps its type only where a constraint asks for it",
    'declare function f<K extends string, N>(o: { k: K; n: N[] }, s?: string): [K, N];\nconst r = f({ k: "a", n: [1] }, "s");',
    '["a", number]',
  ],
  [
    "a literal keeps its type for a const type parameter",
    'declare function f<const T>(list: T[], other: unknown): T;\nconst r = f(["a", 1], 2);',
    '"a" | 1',
  ],
  [
    "a literal keeps its type for a template literal type",
    'const r = { a: "id-1", b: ["B"], c: "c" } satisfies { a: `id-${number}`; b: Uppercase<string>[]; c: string };',
    '{ a: "id-1"; b: "B"[]; c: string; }',
  ],
  [
    "a literal that one overload takes as any string is a literal for the next",
    'declare function f(s: string, n: number): 1;\ndeclare function f<T extends string>(s: T, n: string): T;\nconst r = f("a", "b");',
    '"a"',
  ],
  [
    "a type parameter is an ordinary type argument in its own function",
    "function f<T>(x: T, again?: boolean): T[] { return again ? f(x) : [x] }\nconst r = f<string>;",
    "(x: string, again?: boolean | undefined) => string[]",
  ],
  [
    "`this` in an arrow function is that of the nearest method",
    "class A { m() { return [() => this, { o: 1, m() { return (() => this.o)() } }.m()] as const } static s() { return () => this } }\nconst r = [new A().m(), A.s()] as const;",
    "readonly [readonly [() => A, number], () => typeof A]",
  ],
])("%s", async (_, source, expected) => {
  expect(await typeOfList(source + "\nconst n: number = [r] as const;")).toBe(`readonly [${expected}]`);
});

test.concurrent("intersections, unions and templates of hundreds of keys", async () => {
  expect(
    await errorsOf(`type Keys = ${Array.from({ length: 300 }, (_, i) => `"k${i}"`).join(" | ")};
      enum Key { One = "k1" }
      const answers: number = null! as [
        "k1" & Keys,
        Keys & "other",
        Key.One & Keys,
        Keys & ("k3" | "other" | "k2"),
        \`a\${Keys}\` & ("ak1" | "k1a"),
        \`\${Keys}a\` & ("ak1" | "k1a"),
        ("a" | Keys | "") & ("a" | "ak1"),
        Exclude<Keys | \`k1\${string}\` | \`k\${string}9\`, \`k\${2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}\${string}\`>,
      ];`),
  ).toEqual([
    `TS2322: Type '["k1", never, Key, "k2" | "k3", "ak1", "k1a", "a", "k0" | \`k\${string}9\` | \`k1\${string}\`]' is not assignable to type 'number'.`,
  ]);
});
