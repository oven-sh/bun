// A callback of a generic call gets its parameter types from the call's signature. That fixes the type parameters that a mapper is asked for when it
// instantiates those parameter types, and no others. The type of `fn(<A>(a: A) => a)` counted as a mention of every type parameter, so one that was only
// inferred later was fixed as `unknown`.
// https://github.com/oven-sh/bun/issues/50471
// https://github.com/oven-sh/bun/issues/51410
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } });
const prelude = `declare function fn<P, R>(f: (p: P) => R): (p: P) => R;
const g = fn(<A>(a: A) => a);
`;
const unknownAt = (at: string) => `main.ts(${at}): error TS2322: Type 'unknown' is not assignable to type 'number'.`;

async function check(source: string) {
  using dir = tempDir("check-type-parameters-not-mentioned", {
    "tsconfig.json": tsconfig,
    "main.ts": prelude + source,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const errors = Array.from((stdout + stderr).matchAll(/^main\.ts\(\d+,\d+\): error .*$/gm), ([line]) => line);
  return { errors, exitCode };
}

// The errors are those of TypeScript 7.0.2 and 7.1.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "that is the result of the call",
    `declare function use<B>(f: (s: typeof g) => B): B;
const b = use((s) => s);
export const same: typeof g = b;
export const called: number = use((s) => { return s(1); });
`,
    [],
  ],
  // https://github.com/oven-sh/bun/issues/51410
  [
    "of a call through a class, with the signature in its heritage clause",
    `interface Service<Shape> { new (): {}; use<B>(f: (s: Shape) => B): B; }
declare function service<Shape>(shape: Shape): Service<Shape>;
class InHeritage extends service({ g }) {}
const ofClass = InHeritage.use((s) => s.g("a"));
export const called: string = ofClass;
const Outside = service({ g });
const ofConstant = Outside.use((s) => s.g("a"));
export const same: string = ofConstant;
export const neither: [number, number] = [ofClass, ofConstant];
`,
    [
      "main.ts(11,43): error TS2322: Type 'string' is not assignable to type 'number'.",
      "main.ts(11,52): error TS2322: Type 'string' is not assignable to type 'number'.",
    ],
  ],
  [
    "of a call through a class, with the signature in a function in its heritage clause",
    `interface Service<Shape> { new (): {}; use<B>(f: (s: Shape) => B): B; }
declare function service<Shape>(o: { make: () => Shape }): Service<Shape>;
class InFunction extends service({ make: () => ({ g }) }) {}
const b = InFunction.use((s) => s.g("a"));
export const called: number = b;
`,
    ["main.ts(7,14): error TS2322: Type 'string' is not assignable to type 'number'."],
  ],
  [
    "of a callback that does not read its parameter, and with a contextual type for the call",
    `declare function use<B>(f: (s: typeof g) => B): B;
const b = use((s) => 1);
export const unread: string = b;
export const inContext: number = use((s) => s);
`,
    [
      "main.ts(5,14): error TS2322: Type 'number' is not assignable to type 'string'.",
      "main.ts(6,14): error TS2322: Type '<A>(p: A) => A' is not assignable to type 'number'.",
    ],
  ],
  [
    "of a method of an array and of a promise",
    `export const mapped: number[] = [g].map((s) => s(1));
export const values: string = Object.values({ g }).map((s) => s(true));
const later = Promise.resolve(g).then((s) => s(1));
export const awaited: Promise<string> = later;
`,
    [
      "main.ts(4,14): error TS2322: Type 'boolean[]' is not assignable to type 'string'.",
      "main.ts(6,14): error TS2322: Type 'Promise<number>' is not assignable to type 'Promise<string>'.",
    ],
  ],
  [
    "of a later callback",
    `declare function two<B>(f: (s: typeof g) => void, k: (x: number) => B): B;
const b = two((s) => {}, (x) => x);
export const later: number = b;
declare function three<B>(first: () => B, f: (s: typeof g) => void, k: (x: number) => B): B;
const both = three(() => null, (s) => {}, (x) => x);
export const before: number | null = both;
export const after: null = both;
`,
    ["main.ts(9,14): error TS2322: Type 'number | null' is not assignable to type 'null'."],
  ],
  [
    "beside a rest parameter",
    `declare function two<B, T extends unknown[]>(f: (s: typeof g, ...rest: T) => void, k: (x: number) => B): B;
const b = two((s) => {}, (x) => x);
export const later: number = b;
`,
    [],
  ],
  [
    "of a later member of a literal",
    `declare function method<B>(o: { f(s: typeof g): void; k(x: number): B }): B;
const b = method({ f(s) {}, k(x) { return x; } });
export const ofMethod: number = b;
declare function element<B>(a: [(s: typeof g) => void, (x: number) => B]): B;
const c = element([(s) => {}, (x) => x]);
export const ofElement: number = c;
`,
    [],
  ],
  [
    "beside a ThisType",
    `declare function define<B>(o: { m: { f(): unknown } & ThisType<typeof g>; k: (x: number) => B }): B;
const b = define({ m: { f() { return this; } }, k: (x) => x });
export const later: number = b;
`,
    [],
  ],
  [
    "of `new` and of a tagged template",
    `declare class Made<B> { constructor(f: (s: typeof g) => void, k: (x: number) => B); made: B; }
const b = new Made((s) => {}, (x) => x);
export const constructed: number = b.made;
declare function tag<B>(strings: TemplateStringsArray, f: (s: typeof g) => void, k: (x: number) => B): B;
const c = tag\`\${(s) => {}}\${(x) => x}\`;
export const tagged: number = c;
`,
    [],
  ],
  [
    "after a generic function as the argument",
    `declare function two<B>(f: (s: typeof g) => void, k: (x: number) => B): B;
declare function generic<T>(s: T): void;
const b = two(generic, (x) => x);
export const later: number = b;
`,
    [],
  ],
  [
    "after a construct signature",
    `declare function construct<P, R>(f: new (p: P) => R): new (p: P) => R;
declare const Generic: new <A>(a: A) => A[];
const made = construct(Generic);
declare function two<B>(f: (s: typeof made) => void, k: (x: number) => B): B;
const b = two((s) => {}, (x) => x);
export const later: number = b;
`,
    [],
  ],
  [
    "after two generic functions in a row",
    `declare function pipe<A, B, C>(ab: (a: A) => B, bc: (b: B) => C): (a: A) => C;
const piped = pipe(<T>(x: T) => [x], <U>(y: U) => ({ y }));
declare function two<B>(f: (s: typeof piped) => void, k: (x: number) => B): B;
const b = two((s) => {}, (x) => x);
export const later: number = b;
`,
    [],
  ],
  [
    "after a signature with an outer type parameter",
    `declare function identity<T>(x: T): T;
function outer<Q>(q: Q) {
  const inner = fn(<A>(a: A) => [a, q] as const);
  const expression = identity<Q>;
  function two<B>(f: (s: typeof inner) => void, k: (x: number) => B): B { return null!; }
  function ofExpression<B>(f: (s: typeof expression) => void, k: (x: number) => B): B { return null!; }
  const b = two((s) => {}, (x) => x);
  const inside: number = b;
  const c = ofExpression((s) => {}, (x) => x);
  const insideToo: number = c;
  return inner;
}
const instantiated = outer(1);
declare function two<B>(f: (s: typeof instantiated) => void, k: (x: number) => B): B;
const b = two((s) => {}, (x) => x);
export const outside: number = b;
`,
    [],
  ],
  [
    "after a signature in a larger type",
    `const list = [g];
class Holder { held = fn(<A>(a: A) => a); }
declare function union<B>(f: (s: typeof g | undefined) => void, k: (x: number) => B): B;
declare function intersection<B>(f: (s: typeof g & { tag: 1 }) => void, k: (x: number) => B): B;
declare function array<B>(f: (s: typeof list) => void, k: (x: number) => B): B;
declare function property<B>(f: (s: Holder["held"]) => void, k: (x: number) => B): B;
const b = union((s) => {}, (x) => x);
export const inUnion: number = b;
const c = intersection((s) => {}, (x) => x);
export const inIntersection: number = c;
const d = array((s) => {}, (x) => x);
export const inArray: number = d;
const e = property((s) => {}, (x) => x);
export const ofProperty: number = e;
`,
    [],
  ],
  [
    "of an alias and of an interface",
    `type Callback<T> = (s: typeof g) => T;
declare function use<C>(f: Callback<C>): C;
const b = use((s) => 1);
export const ofAlias: number = b;
interface Selector<R> { (s: typeof g): R }
declare function select<C>(f: Selector<C>): C;
const c = select((s) => 1);
export const ofInterface: number = c;
`,
    [],
  ],
  // This ran out of stack.
  [
    "with the signature as its default or its constraint",
    `declare function withDefault<B = typeof g>(x?: B): B;
const b = withDefault();
export const ofDefault: typeof g = b;
declare function constrained<B extends typeof g, C>(x: B, f: (b: B) => void, k: (x: number) => C): C;
const c = constrained(g, (b) => {}, (x) => x);
export const ofConstraint: number = c;
class Box<T, D = ReturnType<typeof make>> { constructor(public t: T, public d?: D) {} }
function make() { return fn(<A>(a: A) => a); }
export const box = new Box(1);
`,
    [],
  ],
  // In the rest a mapper is asked for the type parameter, which is fixed as `unknown`.
  [
    "that another parameter of the callback mentions",
    `declare function two<B>(f: (s: typeof g, b: B) => void, k: (x: number) => B): B;
const b = two((s, b) => {}, (x) => x);
export const later: number = b;
`,
    [unknownAt("5,14")],
  ],
  [
    "that the signature mentions",
    `function two<B>(f: (s: typeof h) => void, k: (x: number) => B, h = fn(<A>(a: A) => [a, null! as B] as const)): B { return null!; }
const b = two((s) => {}, (x) => x);
export const later: number = b;
`,
    [unknownAt("5,14")],
  ],
  [
    "that is the type argument of the receiver",
    `declare class Box<X> { fn<P, R>(f: (p: P) => R): (p: P, x: X) => R; }
function two<B>(h = (null! as Box<B>).fn(<A>(a: A) => a), f: (s: typeof h) => void, k: (x: number) => B): B { return null!; }
const b = two(undefined, (s) => {}, (x) => x);
export const later: number = b;
const c = two(undefined, (s) => { s(1, null!); }, (x) => x);
export const called: number = c;
`,
    [unknownAt("6,14"), unknownAt("8,14")],
  ],
  [
    "that the constraint of a copied type parameter mentions",
    `function outer<Q>() { return <A extends Q>(a: A) => 1; }
function two<B>(f: (s: typeof h) => void, k: (x: number) => B, h = fn(outer<B>())): B { return null!; }
const b = two((s) => {}, (x) => x);
export const later: number = b;
`,
    [unknownAt("6,14")],
  ],
  [
    "that the alias of a union names",
    `type Maybe<T> = typeof g | undefined;
declare function two<B>(f: (s: Maybe<B>) => void, k: (x: number) => B): B;
const b = two((s) => {}, (x) => x);
export const later: number = b;
`,
    [unknownAt("6,14")],
  ],
  [
    "that is an outer type argument of the signature",
    `declare class Box<S> {
  constructor(f: (s: typeof h) => S);
  wrap<Args extends any[], R>(f: (...a: Args) => R): (...a: Args) => R | S;
  value: S;
}
declare const strings: Box<string>;
const h = strings.wrap(<A>(a: A) => a);
const made = new Box((s) => 1);
export const later: number = made.value;
`,
    [unknownAt("11,14")],
  ],
  // The first of each pair has the signature beside it. The second has no signature, and was never fixed.
  [
    "that the alias of an indexed access names",
    `type At<T, K extends keyof T, Tag> = T[K];
declare function beside<T extends { x: unknown }, Tag>(f: (s: [typeof g, At<T, "x", Tag>]) => void, t: T, k: (x: number) => Tag): Tag;
const b = beside((s) => {}, { x: 1 }, (x) => x);
export const later: number = b;
declare function alone<T extends { x: unknown }, Tag>(f: (s: At<T, "x", Tag>) => void, t: T, k: (x: number) => Tag): Tag;
const c = alone((s) => {}, { x: 1 }, (x) => x);
export const without: number = c;
`,
    [unknownAt("6,14"), unknownAt("9,14")],
  ],
  [
    "that the alias of a member of a union names",
    `type Maybe<T> = typeof g | undefined;
declare function two<B>(f: (s: Maybe<B> | null) => void, k: (x: number) => B): B;
const b = two((s) => {}, (x) => x);
export const later: number = b;
type Nullable<T, U> = T | null;
declare function plain<A, B>(f: (s: Nullable<A, B>) => void, k: (x: number) => B): B;
const c = plain((s) => {}, (x) => x);
export const without: number = c;
`,
    [unknownAt("6,14"), unknownAt("10,14")],
  ],
  [
    "that is the type argument of the receiver, in a union of function types and in a this parameter",
    `declare class Box<X> { fn<P, R>(f: (p: P) => R): (p: P, x: X) => R; }
function either<B>(h = (null! as Box<B>).fn(<A>(a: A) => a), f: ((s: typeof h) => void) | ((s: typeof h) => string), k: (x: number) => B): B { return null!; }
const b = either(undefined, (s) => {}, (x) => x);
export const ofUnion: number = b;
function bound<B>(h = (null! as Box<B>).fn(<A>(a: A) => a), f: (this: typeof h, n: number) => void, k: (x: number) => B): B { return null!; }
const c = bound(undefined, function (n) {}, (x) => x);
export const ofThis: number = c;
`,
    [unknownAt("6,14"), unknownAt("9,14")],
  ],
])("a type parameter %s", async (_, source, expected) => {
  const { errors, exitCode } = await check(source);
  expect(errors).toEqual(expected);
  expect(exitCode).toBe(expected.length ? 1 : 0);
});

// What else depends on which type parameters such a signature counts as mentioning.
test.concurrent.each<[string, string, string[]]>([
  [
    "a later call and a print of the signature",
    `function outer<Q>() { return <A extends Q>(a: A) => 1; }
function kept<B>(b: B, h = fn(outer<B>()), r?: ReturnType<typeof h>) { return h; }
kept({ n: 1 })("x");
export const printed: never = kept({ n: 1 });
`,
    [
      "main.ts(5,16): error TS2345: Argument of type 'string' is not assignable to parameter of type '{ n: number; }'.",
      "main.ts(6,14): error TS2322: Type '<A extends { n: number; }>(p: A) => number' is not assignable to type 'never'.",
    ],
  ],
  [
    "a call of the function inside itself",
    `function outer<Q>() { return <A extends Q>(a: A) => 1; }
const first = rec<string>();
function rec<B>(h = fn(outer<B>()), x?: typeof h): typeof h {
  const inner = rec<B>();
  inner(1);
  inner("");
  const n: never = inner;
  return inner;
}
`,
    [
      "main.ts(7,9): error TS2345: Argument of type 'number' is not assignable to parameter of type 'string'.",
      "main.ts(9,9): error TS2322: Type '<A extends string>(p: A) => number' is not assignable to type 'never'.",
      "main.ts(10,3): error TS2322: Type '<A extends string>(p: A) => number' is not assignable to type '<A extends B>(p: A) => number'.",
    ],
  ],
  [
    "the constraints that a message prints",
    `declare function identity<T>(x: T): T;
type G = typeof g;
declare function constrained<F extends <T extends G>(t: T) => void>(f: F): F;
export const ofSignature: number = constrained((t) => {});
function outer<Q>(q: Q) {
  const expression = identity<Q>;
  type Expression = typeof expression;
  function inner<F extends <T extends Expression>(t: T) => void>(f: F): F { return f; }
  const ofExpression: number = inner((t) => {});
}
`,
    [
      "main.ts(6,14): error TS2322: Type '<T extends <A>(p: A) => A>(t: T) => void' is not assignable to type 'number'.",
      "main.ts(11,9): error TS2322: Type '<T extends Expression>(t: T) => void' is not assignable to type 'number'.",
    ],
  ],
  [
    "a generic call as the argument of an outer call",
    `declare function id<T>(x: T): T;
declare function outer<B extends ReturnType<typeof make>>(f: typeof g, k: () => B): B;
function make() { return outer(id((a) => a), () => 1); }
export const made: number = make();
`,
    [
      "main.ts(4,34): error TS2313: Type parameter 'B' has a circular constraint.",
      "main.ts(5,10): error TS7023: 'make' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "main.ts(5,46): error TS7024: Function implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
    ],
  ],
  [
    "an infer type parameter beside the signature",
    `type One<X> = 1;
type Inferred<T> = T extends typeof g | One<infer U extends Inferred<U>> ? U : never;
declare function infer<T>(x: T): Inferred<T>;
export const inferred = infer(1);
`,
    ["main.ts(4,61): error TS2313: Type parameter 'U' has a circular constraint."],
  ],
])("%s", async (_, source, expected) => {
  const { errors, exitCode } = await check(source);
  expect(errors).toEqual(expected);
  expect(exitCode).toBe(expected.length ? 1 : 0);
});
