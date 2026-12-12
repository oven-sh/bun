// The declarations of a property of an object literal: a getter and a setter, a name that the literal assigns again,
// and a computed name that names a member the literal already has. TypeScript keeps them on the symbol of the member.
// With `isolatedDeclarations` it compares a literal with its type member by member only if the type's properties have
// as many declarations as the literal has members, and the first declaration decides where an error is reported.
import { expect, test } from "bun:test";
import { bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";
import { env } from "./differential";

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    lib: ["esnext"],
    types: [],
    skipLibCheck: true,
  },
});
const isolatedDeclarations = ["--declaration", "true", "--isolatedDeclarations", "true"];

const project = (files: Record<string, string>) =>
  tempDir("check-declarations-of-a-literal-member", { "tsconfig.json": tsconfig, ...files });

/** What `bun check` prints for the project in `dir`. */
async function check(dir: { toString(): string }, args: string[] = []) {
  const { stdout, exitCode } = await run([bunExe(), "check", "--no-pretty", ...args], String(dir), env);
  return { stdout: stdout.trimEnd(), exitCode };
}

// `checkObjectLiteral` keeps the last member of a name, with the declarations of that member's symbol. The binder gives a
// property and an accessor of one name the same symbol, and a method or a second getter a symbol of its own.
// `pseudoTypeEquivalentToType` compares the literal member by member only if it has as many members as the properties
// of the type have declarations. Each `// @ts-ignore` hides the errors for the name that repeats.
test.concurrent(
  "isolatedDeclarations: an accessor and a property of one name are two declarations of one property",
  async () => {
    using dir = project({
      "a.ts": `// @ts-ignore
export const getterThenArray = { get d() { return 1; }, d: [1] };
// @ts-ignore
export const numberThenSetter = { d: 1, set d(x) {} };
// @ts-ignore
export const arraysOfBoth = { get d() { return [1]; }, d: [1] };
// @ts-ignore
export const setterThenString = { set d(x: number) {}, d: "" };
// @ts-ignore
export const stringThenGetter = { d: "", get d(): number { return 1; } };
// @ts-ignore
export const arrayBetweenAccessors = { get d() { return 1; }, d: [1], set d(x) {} };
// @ts-ignore
export const arrayBeforeAccessors = { d: [1], set d(x: number) {}, get d() { return 1; } };
// @ts-ignore
export const annotatedAccessorsThenNumber = { get d(): number { return 1; }, set d(x: number) {}, d: 1 };
// @ts-ignore
export const annotatedAccessorsThenArray = { get d(): number { return 1; }, set d(x: number) {}, d: [1] };
// @ts-ignore
export const methodThenArray = { d() { return 1; }, d: [1] };
// @ts-ignore
export const getterThenMethod = { get d() { return [1]; }, d() { return 1; } };
// @ts-ignore
export const twoGetters = { get d() { return [1]; }, get d() { return 1; } };
// @ts-ignore
export const nested = { a: { get d() { return 1; }, d: [1] }, a: { d: 1, set d(x) {} } };
`,
    });
    const { stdout, exitCode } = await check(dir, isolatedDeclarations);
    expect(stdout).toMatchInlineSnapshot(`
    "a.ts(2,38): error TS9009: At least one accessor must have an explicit type annotation with --isolatedDeclarations.
    a.ts(4,38): error TS9013: Expression type can't be inferred with --isolatedDeclarations.
    a.ts(6,48): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(6,59): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(8,41): error TS9009: At least one accessor must have an explicit type annotation with --isolatedDeclarations.
    a.ts(10,38): error TS9013: Expression type can't be inferred with --isolatedDeclarations.
    a.ts(14,42): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(18,50): error TS9009: At least one accessor must have an explicit type annotation with --isolatedDeclarations.
    a.ts(20,56): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(26,34): error TS9009: At least one accessor must have an explicit type annotation with --isolatedDeclarations."
  `);
    expect(exitCode).toBe(1);
  },
);

// A member with the name `[k]` gets its symbol when the members of the literal are resolved. That symbol has the
// declarations of the member `d` too, and its first declaration is where the type of the property is read from.
test.concurrent(
  "isolatedDeclarations: a late-bound member shares the symbol and the first declaration of the name it computes",
  async () => {
    using dir = project({
      "a.ts": `const k = "d" as const;
// @ts-ignore
export const arrayThenLateGetter = { a: { d: [1] }, a: { d: [1], get [k](): number { return 1; } } };
// @ts-ignore
export const arrayThenLateSetter = { a: { d: [1] }, a: { d: [1], set [k](x: number) {} } };
// @ts-ignore
export const arrayThenLateNumber = { a: { d: [1] }, a: { d: [1], [k]: 2 } };
// @ts-ignore
export const lateArrayThenLateNumber = { a: { d: [1] }, a: { [k]: [1], [k]: 2 } };
// @ts-ignore
export const numberThenLateGetter = { a: { d: 1 }, a: { d: [1], get [k]() { return 1; } } };
// @ts-ignore
const o = { d: [1], get [k]() { return 1; } };
// @ts-ignore
export const target = { a: { d: [1] }, a: o };
export const lines = {
  a: { x: 1 },
  // @ts-ignore
  a: {
    d: [1],
    // @ts-ignore
    [k]: [2] } };
export const linesLateFirst = {
  a: { x: 1 },
  // @ts-ignore
  a: {
    [k]: [1],
    // @ts-ignore
    d: [2] } };
`,
    });
    const { stdout, exitCode } = await check(dir, isolatedDeclarations);
    expect(stdout).toMatchInlineSnapshot(`
    "a.ts(3,61): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(5,61): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(7,61): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(9,67): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(11,60): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(13,16): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(20,8): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(29,8): error TS9017: Only const arrays can be inferred with --isolatedDeclarations."
  `);
    expect(exitCode).toBe(1);
  },
);

// The declarations are those of the symbol in the file of the literal. After a method, a property is the one
// declaration of a symbol of its own.
test.concurrent(
  "isolatedDeclarations: counts the declarations of a literal in another file, and of a property after a method",
  async () => {
    using dir = project({
      "b.ts": `// @ts-ignore
export const pair = { get d(): number { return 1; }, d: 3 };
// @ts-ignore
export const twice = { d: 2, d: 3 };
`,
      "a.ts": `import { pair, twice } from "./b";
// @ts-ignore
const method = { d() {}, d: 2, d: 3 };
// @ts-ignore
export const fromOtherFile = { a: { d: 1 }, a: pair };
// @ts-ignore
export const twiceFromOtherFile = { a: { d: 1, d: 2 }, a: twice };
// @ts-ignore
export const afterMethod = { a: { d: 1 }, a: method };
// @ts-ignore
export const twiceAfterMethod = { a: { d: 1, d: 2 }, a: method };
`,
    });
    const { stdout, exitCode } = await check(dir, isolatedDeclarations);
    expect(stdout).toMatchInlineSnapshot(`
    "a.ts(7,59): error TS9013: Expression type can't be inferred with --isolatedDeclarations.
    a.ts(9,46): error TS9013: Expression type can't be inferred with --isolatedDeclarations."
  `);
    expect(exitCode).toBe(1);
  },
);

// A property that a spread, a mapped type, an intersection or an inference through a mapped type makes from the
// property of a literal has that property's declarations.
test.concurrent(
  "isolatedDeclarations: a property made from the property of a literal has its two declarations",
  async () => {
    using dir = project({
      "a.ts": `// @ts-ignore
const o = { get d(): number { return 1; }, d: 1 };
const spread = { ...o };
declare function map<T>(t: T): { [K in keyof T]: T[K] };
const mapped = map(o);
declare const intersected: typeof o & { e: string };
// @ts-ignore
const boxes = { get d(): { x: number } { return { x: 1 }; }, d: { x: 1 } };
declare function unbox<T>(t: { [K in keyof T]: { x: T[K] } }): T;
const inferred = unbox(boxes);
// @ts-ignore
export const once = { a: { d: 1 }, a: spread, b: { d: 1 }, b: mapped, c: { d: 1, e: "" }, c: intersected, e: { d: 1 }, e: inferred };
// @ts-ignore
export const twice = { a: { d: 1, d: 2 }, a: spread, b: { d: 1, d: 2 }, b: mapped, c: { d: 1, d: 2, e: "" }, c: intersected, e: { d: 1, d: 2 }, e: inferred };
`,
    });
    const { stdout, exitCode } = await check(dir, isolatedDeclarations);
    expect(stdout).toMatchInlineSnapshot(`
    "a.ts(14,46): error TS9013: Expression type can't be inferred with --isolatedDeclarations.
    a.ts(14,76): error TS9013: Expression type can't be inferred with --isolatedDeclarations.
    a.ts(14,113): error TS9013: Expression type can't be inferred with --isolatedDeclarations.
    a.ts(14,148): error TS9013: Expression type can't be inferred with --isolatedDeclarations."
  `);
    expect(exitCode).toBe(1);
  },
);

// Without the check nothing reports the name that repeats, and the declaration errors are all there is.
test.concurrent("isolatedDeclarations: reports the first declaration of a late-bound name under noCheck", async () => {
  using dir = project({
    "a.ts": `const k = "d" as const;
export const v = { a: { d: [1] }, a: { d: [1], get [k](): number { return 1; } } };
`,
  });
  const { stdout, exitCode } = await check(dir, [...isolatedDeclarations, "--noCheck", "true"]);
  expect(stdout).toMatchInlineSnapshot(
    `"a.ts(2,43): error TS9017: Only const arrays can be inferred with --isolatedDeclarations."`,
  );
  expect(exitCode).toBe(1);
});

// The node builder reuses the syntax of a literal under the same condition where no declaration file is written,
// so the text of its type in a message depends on the declarations too. A setter that comes first gives the
// property its type annotation.
test.concurrent(
  "prints the type of a literal from its syntax if its members are the declarations of its properties",
  async () => {
    using dir = project({
      "a.ts": `const k = "d" as const;
const s: unique symbol = Symbol();
type N = number;
// @ts-ignore
const repeated = { a: { get d(): number { return 1; }, d: 1, set d(x: number) {} } };
export const n1: never = repeated;
const setterFirst = { a: { set [k](x: N) {}, get [k](): number { return 1; } } };
export const n2: never = setterFirst;
const getterFirst = { a: { get [k](): number { return 1; }, set [k](x: N) {} } };
export const n3: never = getterFirst;
const symbolKey = { a: { set [s](x: N) {}, get [s](): number { return 1; } } };
export const n4: never = symbolKey;
const earlySetter = { a: { set d(x: N) {}, get [k](): number { return 1; } } };
export const n5: never = earlySetter;
const earlyGetter = { a: { get d(): N { return 1; }, set [k](x: number) {} } };
export const n6: never = earlyGetter;
`,
      "b.js": `// @ts-ignore
const v = { a: { x: 1, y: 1, y: 1 }, a: { get x() { this.y = 1; return 1; }, y: 2 } };
/** @type {number} */
export const n = v;
`,
    });
    const { stdout, exitCode } = await check(dir, ["--allowJs", "--checkJs"]);
    expect(stdout).toMatchInlineSnapshot(`
    "a.ts(6,14): error TS2322: Type '{ a: { get d(): number; d: number; set d(x: number); }; }' is not assignable to type 'never'.
    a.ts(8,14): error TS2322: Type '{ a: { d: N; }; }' is not assignable to type 'never'.
    a.ts(10,14): error TS2322: Type '{ a: { d: number; }; }' is not assignable to type 'never'.
    a.ts(12,14): error TS2322: Type '{ a: { [s]: N; }; }' is not assignable to type 'never'.
    a.ts(14,14): error TS2322: Type '{ a: { d: N; }; }' is not assignable to type 'never'.
    a.ts(16,14): error TS2322: Type '{ a: { d: N; }; }' is not assignable to type 'never'.
    b.js(4,14): error TS2322: Type '{ a: { x: number; y: number; y: number; }; }' is not assignable to type 'number'."
  `);
    expect(exitCode).toBe(1);
  },
);

// The error for a property that the target doesn't have is at `prop.ValueDeclaration`, the first declaration of the
// symbol: for a late-bound pair that is the accessor that comes first.
test.concurrent("reports TS2353 at the first accessor of a late-bound pair", async () => {
  using dir = project({
    "a.ts": `const k = "b" as const;
const sym: unique symbol = Symbol();
declare function f(p: { a: number }): void;
export const nested: { o: { a: number } } = { o: { a: 1,
  set [k](v: number) {},
  get [k](): number { return 1; } } };
f({ a: 1,
  set [sym](v: number) {},
  get [sym](): number { return 1; } });
export const getterFirst: { a: number } = { a: 1,
  get [k](): number { return 1; },
  set [k](v: number) {} };
`,
  });
  const { stdout, exitCode } = await check(dir);
  expect(stdout).toMatchInlineSnapshot(`
    "a.ts(5,7): error TS2353: Object literal may only specify known properties, and '[k]' does not exist in type '{ a: number; }'.
    a.ts(8,7): error TS2353: Object literal may only specify known properties, and '[sym]' does not exist in type '{ a: number; }'.
    a.ts(11,7): error TS2353: Object literal may only specify known properties, and '[k]' does not exist in type '{ a: number; }'."
  `);
  expect(exitCode).toBe(1);
});

// The early-bound accessor is the first declaration of the pair, so the directive above it covers the error.
test.concurrent("a directive above the early-bound accessor of a pair covers TS2353", async () => {
  using dir = project({
    "a.ts": `const k = "b" as const;
declare function f(p: { a: number }): void;
f({ a: 1,
  get [k](): number { return 1; },
  // @ts-expect-error
  set b(v: number) {} });
`,
  });
  const { stdout, exitCode } = await check(dir);
  expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 0 });
});

// `pseudoTypeEquivalentToType` finds the property of an element by the name of the symbol that the binder gave the
// member, which is `+1` for `[+1]`. If the type has no such property, it takes the one whose value declaration is the
// element.
test.concurrent(
  "isolatedDeclarations: the property of a member has the name that the binder gave the member",
  async () => {
    using dir = project({
      "a.ts": `export const getterMergedWithString = { get [+1](): number { return 1; }, "+1": 1 };
export const annotatedPair = { get [+1](): number { return 1; }, set [+1](x: number) {} };
export const setterFirstPair = { set [+1](x: number) {}, get [+1](): number { return 1; } };
// @ts-ignore
export const getterBesideOne = { get [+1]() { return 1; }, 1: [1] };
// @ts-ignore
export const oneBesideSetter = { 1: [1], set [+1](x: number) {} };
// @ts-ignore
export const twice = { [+1]: 1, [+1]: 1 };
// @ts-ignore
export const twiceArrays = { [+1]: [1], [+1]: [1] };
// @ts-ignore
export const negativeZero = { get [-0](): number { return 1; }, "-0": 1 };
// @ts-ignore
export const negativeZeroTwice = { [-0]: 1, [-0]: 1 };
`,
    });
    const { stdout, exitCode } = await check(dir, isolatedDeclarations);
    expect(stdout).toMatchInlineSnapshot(`
    "a.ts(5,63): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(7,37): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(9,39): error TS9013: Expression type can't be inferred with --isolatedDeclarations.
    a.ts(11,36): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(11,47): error TS9013: Expression type can't be inferred with --isolatedDeclarations.
    a.ts(15,51): error TS9013: Expression type can't be inferred with --isolatedDeclarations."
  `);
    expect(exitCode).toBe(1);
  },
);

// `serializeTypeForDeclaration` of a member reads the type of the member's symbol: that of its get accessor, or else
// that of its first declaration. So the literal that a later member of the name has is not compared.
test.concurrent("isolatedDeclarations: a later member of a name has the type of the symbol of the name", async () => {
  using dir = project({
    "a.ts": `const k = "d" as const;
// @ts-ignore
const late = { d: [1], [k]: 1 };
// @ts-ignore
export const lateNumberAfterArray = { a: { d: 1, d: 2 }, a: late };
// @ts-ignore
const plain = { e: 1, d: [1], d: 1 };
// @ts-ignore
export const plainNumberAfterArray = { a: { e: 1, d: 1, d: 2 }, a: plain };
// @ts-ignore
const accessor = { d: [1], get [k]() { return 1; } };
// @ts-ignore
export const lateGetterAfterArray = { a: { d: 1, d: 2 }, a: accessor };
`,
  });
  const { stdout, exitCode } = await check(dir, isolatedDeclarations);
  expect(stdout).toMatchInlineSnapshot(`
    "a.ts(5,61): error TS9013: Expression type can't be inferred with --isolatedDeclarations.
    a.ts(9,68): error TS9013: Expression type can't be inferred with --isolatedDeclarations.
    a.ts(13,61): error TS9013: Expression type can't be inferred with --isolatedDeclarations."
  `);
  expect(exitCode).toBe(1);
});

// `getPropertiesOfType` of a union: the properties that all its members have.
test.concurrent(
  "isolatedDeclarations: counts the declarations of the properties that the members of a union share",
  async () => {
    using dir = project({
      "a.ts": `const k = "d" as const;
// @ts-ignore
const o = { get d() { return 1; }, get [k]() { return 1; } };
type O = typeof o;
interface OI extends O {}
declare const either: O | OI;
// @ts-ignore
export const once = { a: { d: 1 }, a: either };
// @ts-ignore
export const twice = { a: { d: 1, d: 2 }, a: either };
`,
    });
    const { stdout, exitCode } = await check(dir, isolatedDeclarations);
    expect(stdout).toMatchInlineSnapshot(`
    "a.ts(3,40): error TS9038: Computed property names on class or object literals cannot be inferred with --isolatedDeclarations.
    a.ts(8,39): error TS9013: Expression type can't be inferred with --isolatedDeclarations."
  `);
    expect(exitCode).toBe(1);
  },
);

// `createUnionOrIntersectionProperty`: the property of an intersection has each declaration of the properties of its
// constituents once. A mapped type and a spread give their property the declarations of the property they copy.
test.concurrent(
  "isolatedDeclarations: counts a declaration that the constituents of an intersection share once",
  async () => {
    using dir = project({
      "a.ts": `// @ts-ignore
const o = { get d(): number { return 1; }, d: 1 };
type O = typeof o;
interface OI extends O {}
declare const shared: O & OI;
// @ts-ignore
export const once = { a: { d: 1 }, a: shared };
// @ts-ignore
export const twice = { a: { d: 1, d: 2 }, a: shared };
// @ts-ignore
export const four = { a: { d: 1, d: 2, d: 3, d: 4 }, a: shared };
declare const withOther: O & { d: number };
// @ts-ignore
export const twiceWithOther = { a: { d: 1, d: 2 }, a: withOther };
// @ts-ignore
export const thriceWithOther = { a: { d: 1, d: 2, d: 3 }, a: withOther };
declare const withMapped: O & Readonly<O>;
// @ts-ignore
export const twiceWithMapped = { a: { d: 1, d: 2 }, a: withMapped };
// @ts-ignore
export const fourWithMapped = { a: { d: 1, d: 2, d: 3, d: 4 }, a: withMapped };
const plain = { e: 1 };
const spread = { ...plain };
declare const withSpread: typeof plain & typeof spread;
// @ts-ignore
export const onceWithSpread = { a: { e: 1 }, a: withSpread };
// @ts-ignore
export const twiceWithSpread = { a: { e: 1, e: 2 }, a: withSpread };
`,
    });
    const { stdout, exitCode } = await check(dir, isolatedDeclarations);
    expect(stdout).toMatchInlineSnapshot(`
    "a.ts(9,46): error TS9013: Expression type can't be inferred with --isolatedDeclarations.
    a.ts(16,62): error TS9013: Expression type can't be inferred with --isolatedDeclarations.
    a.ts(19,56): error TS9013: Expression type can't be inferred with --isolatedDeclarations.
    a.ts(26,49): error TS9013: Expression type can't be inferred with --isolatedDeclarations."
  `);
    expect(exitCode).toBe(1);
  },
);

// No file is checked with `noCheck`, and a file with `// @ts-nocheck` isn't either. There the declaration emitter is
// the first to ask for the type of `v`, so the getter that reads `v` is in a cycle and doesn't decide its type.
test.concurrent.each([
  ["noCheck", ["--noCheck", "true"], ""],
  ["// @ts-nocheck", [], "// @ts-nocheck\n"],
])(
  "isolatedDeclarations: a literal that reads itself in a file that %s leaves unchecked",
  async (_, flags, directive) => {
    using dir = project({
      "a.ts": `${directive}export const v = { z: 1, get z() { return v.z; } };\n`,
    });
    const { stdout, exitCode } = await check(dir, [...isolatedDeclarations, ...flags]);
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 0 });
  },
);

// A checked file that imports such a file asks for none of its types first, whichever thread checks it.
test.concurrent("isolatedDeclarations: a file with `// @ts-nocheck` that a checked file imports", async () => {
  using dir = project({
    "a.ts": `// @ts-nocheck
export const v = { z: 1, get z() { return v.z; } };
const k = "d" as const;
export const late = { d: [1], get [k]() { return late.d; } };
export const pair = { get p() { return 1; }, set p(x) {}, p: [1] };
export const twice = { a: { d: 1, d: 2 }, a: late };
export const self = { get s() { return self; }, s: 1 };
`,
    "b.ts": `import { v, late, pair, twice, self } from "./a";
export const used: number = [v, late, pair, twice, self].length;
`,
  });
  const expected = [
    `a.ts(4,35): error TS9038: Computed property names on class or object literals cannot be inferred with --isolatedDeclarations.`,
    `a.ts(7,27): error TS9009: At least one accessor must have an explicit type annotation with --isolatedDeclarations.`,
  ].join("\n");
  const threads = [1, 8];
  const runs = threads.map(n => check(dir, [...isolatedDeclarations, "--threads", String(n)]));
  for (const { stdout, exitCode } of await Promise.all(runs)) {
    expect(stdout).toBe(expected);
    expect(exitCode).toBe(1);
  }
});

// `isLateBindableAST` takes an entity name only. A member with any other computed name is no declaration of the
// property that it assigns.
test.concurrent(
  "isolatedDeclarations: a computed name that is no entity name declares no property of the literal",
  async () => {
    using dir = project({
      "a.ts": `const k = "d" as const;
// @ts-ignore
export const arrayThenParenthesizedNumber = { a: { d: [1] }, a: { d: [1], [(k)]: 2 } };
// @ts-ignore
export const arrayThenAssertedNumber = { a: { d: [1] }, a: { d: [1], [k as "d"]: 2 } };
// @ts-ignore
export const arrayThenNonNullNumber = { a: { d: [1] }, a: { d: [1], [k!]: 2 } };
// @ts-ignore
export const arrayThenConstNumber = { a: { d: [1] }, a: { d: [1], ["d" as const]: 2 } };
// @ts-ignore
export const arrayThenSatisfiesNumber = { a: { d: [1] }, a: { d: [1], [k satisfies "d"]: 2 } };
// @ts-ignore
export const numberThenParenthesizedNumber = { a: { d: 1 }, a: { d: 1, [(k)]: 2 } };
`,
    });
    const { stdout, exitCode } = await check(dir, isolatedDeclarations);
    expect(stdout).toMatchInlineSnapshot(`
    "a.ts(3,55): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(5,50): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(7,49): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(9,47): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(11,51): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.
    a.ts(13,72): error TS9038: Computed property names on class or object literals cannot be inferred with --isolatedDeclarations."
  `);
    expect(exitCode).toBe(1);
  },
);

// The late-bound members of a literal are resolved in the file of the literal, whichever file asks and whichever
// thread checks it.
test.concurrent("isolatedDeclarations: counts the late-bound declarations of a literal in another file", async () => {
  using dir = project({
    "a.ts": `import { o1, o2, o3, o4 } from "./b";
// @ts-ignore
export const c1 = { a: { d: 1 }, a: o1, z: [1] };
// @ts-ignore
export const c2 = { a: { d: 1, d: 2 }, a: o1, z: [1] };
// @ts-ignore
export const c3 = { a: { d: 1, d: 2 }, a: o2, z: [1] };
// @ts-ignore
export const c4 = { a: { d: 1, d: 2 }, a: o3, z: [1] };
// @ts-ignore
export const c5 = { a: { e: 1, e: 2 }, a: o4, z: [1] };
// @ts-ignore
export const c6 = { a: { e: 1 }, a: o4, z: [1] };
`,
    "b.ts": `import { k2 } from "./c";
export const k = "d" as const;
// @ts-ignore
export const o1 = { d: 1, [k]: 2 };
// @ts-ignore
export const o2 = { [k]: 1, d: 2 };
// @ts-ignore
export const o3 = { get [k](): number { return 1; }, d: 2 };
// @ts-ignore
export const o4 = { e: 1, [k2]: 2 };
`,
    "c.ts": `import { o1 } from "./b";
export const k2 = "e" as const;
// @ts-ignore
export const viaC = { a: { d: 1, d: 2 }, a: o1 };
`,
  });
  const expected = [
    `a.ts(3,44): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.`,
    `a.ts(5,43): error TS9013: Expression type can't be inferred with --isolatedDeclarations.`,
    `a.ts(5,50): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.`,
    `a.ts(7,43): error TS9013: Expression type can't be inferred with --isolatedDeclarations.`,
    `a.ts(7,50): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.`,
    `a.ts(9,43): error TS9013: Expression type can't be inferred with --isolatedDeclarations.`,
    `a.ts(9,50): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.`,
    `a.ts(11,43): error TS9013: Expression type can't be inferred with --isolatedDeclarations.`,
    `a.ts(11,50): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.`,
    `a.ts(13,44): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.`,
    `b.ts(4,27): error TS9038: Computed property names on class or object literals cannot be inferred with --isolatedDeclarations.`,
    `b.ts(6,21): error TS9038: Computed property names on class or object literals cannot be inferred with --isolatedDeclarations.`,
    `b.ts(8,25): error TS9038: Computed property names on class or object literals cannot be inferred with --isolatedDeclarations.`,
    `b.ts(10,27): error TS9038: Computed property names on class or object literals cannot be inferred with --isolatedDeclarations.`,
    `c.ts(4,45): error TS9013: Expression type can't be inferred with --isolatedDeclarations.`,
  ].join("\n");
  const threads = [1, 8];
  const runs = threads.map(n => check(dir, [...isolatedDeclarations, "--threads", String(n)]));
  for (const { stdout, exitCode } of await Promise.all(runs)) {
    expect(stdout).toBe(expected);
    expect(exitCode).toBe(1);
  }
});

// `combineSymbolTables` puts the declarations of the early-bound symbol first, wherever the late-bound ones are
// written. So the member with the plain name is the value declaration: its initializer is the one that is compared,
// and TS2353 is reported at it.
test.concurrent("the first declaration of a name is the early-bound one, wherever it is written", async () => {
  using dir = project({
    "a.ts": `const k = "d" as const;
export const lateEarlyLate = {
  a: { x: 1 },
  // @ts-ignore
  a: {
    // @ts-ignore
    [k]: [1],
    // @ts-ignore
    d: [2],
    // @ts-ignore
    [k]: [3] } };
`,
  });
  const { stdout, exitCode } = await check(dir, isolatedDeclarations);
  expect(stdout).toMatchInlineSnapshot(
    `"a.ts(9,8): error TS9017: Only const arrays can be inferred with --isolatedDeclarations."`,
  );
  expect(exitCode).toBe(1);

  using excess = project({
    "a.ts": `const k = "b" as const;
declare function f(p: { a: number }): void;
f({ a: 1,
  get [k](): number { return 1; },
  set b(v: number) {} });
export const plain: { a: number } = { a: 1,
  [k]: 1,
  // @ts-ignore
  b: 2,
  // @ts-ignore
  [k]: 3 };
`,
  });
  const reported = await check(excess);
  expect(reported.stdout).toMatchInlineSnapshot(
    `"a.ts(5,7): error TS2353: Object literal may only specify known properties, and 'b' does not exist in type '{ a: number; }'."`,
  );
  expect(reported.exitCode).toBe(1);
});
