import { afterAll, expect, test } from "bun:test";
import { bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";
import { endChildren } from "../children";
import { linesOf, tsc } from "./differential";

afterAll(endChildren);

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    lib: ["esnext"],
    types: [],
  },
});

const source = `type A = { kind: "a"; a: number };
type B = { kind: "b"; b: string };
declare function isAOrB(value: unknown): value is A | B;
class Base {
  base = 0;
}
class Derived extends Base {
  derived = 1;
}

export function unionByDiscriminant(x: A | B) {
  if (x.kind === "a") return x.a;
  return x.b;
}

export function unionByDiscriminantAfterOr(x: A | B, other: boolean) {
  if (other || x.kind === "a") {
    // @ts-expect-error
    return x.a;
  }
  return x.b;
}

export function optionalChain(x: { p?: number } | undefined) {
  if (x?.p !== undefined) return x.p;
  // @ts-expect-error
  return x.p;
}

export function optionalParameter(x?: { p: number }) {
  if (x?.p) return x.p;
  // @ts-expect-error
  return x.p;
}

export function narrowedToUnionFirst(x: unknown) {
  if (!isAOrB(x)) return 0;
  if (x.kind === "a") return x.a;
  return x.b;
}

export function byConstructor(x: Base) {
  if (x.constructor === Derived) {
    const nothing: never = x;
    return nothing;
  }
  return x.base;
}

export function byConstructorKey(x: Base) {
  if (x["constructor"] === Derived) {
    const nothing: never = x;
    return nothing;
  }
  return x.base;
}

export function tupleElements(pair: [A | B, A | B]) {
  if (pair[0].kind === "a") {
    // @ts-expect-error
    pair[1].a;
    return pair[0].a;
  }
  return 0;
}

export function elementsByLiteralKey(cache: (string | number)[], keyed: Record<string, string | number>) {
  if (typeof cache[0] === "string" || typeof cache[1] === "string") {
    // @ts-expect-error
    cache[0].length;
  }
  if (typeof cache[300] === "string" && typeof keyed["k"] === "string") {
    // @ts-expect-error
    cache[301].length;
    // @ts-expect-error
    keyed["j"].length;
    return cache[300].length + keyed["k"].length + keyed.k.length;
  }
  return 0;
}

export function manyReferencesInOneTest(
  a: string | number,
  b: string | number,
  c: string | number,
  d: string | number,
  e: string | number,
  f: string | number,
) {
  if (typeof a === "string" && typeof b === "string" && typeof c === "string" && typeof d === "string" && typeof e === "string") {
    // @ts-expect-error
    f.length;
    return a.length + b.length + c.length + d.length + e.length;
  }
  return 0;
}

export function wholeNameWithoutUnion(x: string) {
  if (x === "a") {
    const literal: "a" = x;
    return literal;
  }
  return x;
}

export function propertyOfNameWithoutUnion(options: { strict?: boolean; name: string }) {
  if (options.strict) {
    const strict: true = options.strict;
    const same: { strict?: boolean; name: string } = options;
    return strict && same.name;
  }
  return options.name;
}

export function neverAfterTestOnObject(x: { p: number }) {
  if (!x) {
    const nothing: never = x;
    return nothing;
  }
  if (x.p > 0 || x.p < 0) return x.p;
  return x.p;
}
`;

test("a test on a property narrows exactly the references TypeScript narrows", async () => {
  using dir = tempDir("check-narrowing-by-property", { "tsconfig.json": tsconfig, "narrowing.ts": source });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "./narrowing.ts"], String(dir));
  expect({ output: exitCode ? stdout + stderr : "", exitCode }).toEqual({ output: "", exitCode: 0 });
});

// In a type, the operand of `typeof` is a name: `a.b` is a qualified name. Where TypeScript asks what kind of node a
// reference is, a qualified name is no access expression: no optional chain contains it, and it is no constant
// reference.
//
// A line that ends in `//: T` assigns to `never`, and the error has to say that the type is `T`. `// TS…` is another
// error of its line. These are the answers of tsc 6.0.2, 7.0.2 and 7.1.0-beta, and a test below asks tsc again.
const queries: Record<string, string> = {
  "optional-chains.ts": `type W = { kind: "a"; n: number } | { kind: "b"; s: string };
type Box = { w?: W };
declare class K {
  k: 1;
}
type Q = { n: number | string; f: K | string; o: object; get(): "a" | "b"; 0: "y" | "z" };
type P = { p?: Q };
declare function isNumber(x: unknown): x is number;
declare function assertNumber(x: unknown): asserts x is number;

// A chain that completes tells that the expression box.w is not undefined. It tells nothing about the name in a query,
// which only the comparison of the property narrows.
export function equal(box: Box) {
  if (box.w?.kind === "a") {
    const q: never = null! as typeof box.w; //: { kind: "a"; n: number; } | undefined
    const e: never = box.w; //: { kind: "a"; n: number; }
  } else {
    const q: never = null! as typeof box.w; //: { kind: "b"; s: string; } | undefined
    const e: never = box.w; //: { kind: "b"; s: string; } | undefined
  }
}
export function notEqual(box: Box) {
  if (box.w?.kind !== "a") return;
  const q: never = null! as typeof box.w; //: { kind: "a"; n: number; } | undefined
  const e: never = box.w; //: { kind: "a"; n: number; }
}
export function notNull(box: Box) {
  if (box.w?.kind != null) {
    const q: never = null! as typeof box.w; //: W | undefined
    const e: never = box.w; //: W
  }
}
export function switched(box: Box) {
  switch (box.w?.kind) {
    case "a": {
      const q: never = null! as typeof box.w; //: { kind: "a"; n: number; } | undefined
      const e: never = box.w; //: { kind: "a"; n: number; }
    }
  }
}
export function typeOf(p: P) {
  if (typeof p.p?.n === "number") {
    const q: never = null! as typeof p.p; //: Q | undefined
    const e: never = p.p; //: Q
  }
}
export function switchedTypeOf(p: P) {
  switch (typeof p.p?.n) {
    case "number": {
      const q: never = null! as typeof p.p; //: Q | undefined
      const e: never = p.p; //: Q
    }
  }
}
export function instanceOf(p: P) {
  if (p.p?.f instanceof K) {
    const q: never = null! as typeof p.p; //: Q | undefined
    const e: never = p.p; //: Q
  }
}
export function predicate(p: P) {
  if (isNumber(p.p?.n)) {
    const q: never = null! as typeof p.p; //: Q | undefined
    const e: never = p.p; //: Q
  }
}
export function assertion(p: P) {
  assertNumber(p.p?.n);
  const q: never = null! as typeof p.p; //: Q | undefined
  const e: never = p.p; //: Q
}
export function forIn(p: P) {
  for (const key in p.p?.o) {
    const q: never = null! as typeof p.p; //: Q | undefined
    const e: never = p.p; //: Q
  }
}
export function call(p: P) {
  if (p.p?.get() === "a") {
    const q: never = null! as typeof p.p; //: Q | undefined
    const e: never = p.p; //: Q
  }
}
export function element(p: P) {
  if (p.p?.[0] === "z") {
    const q: never = null! as typeof p.p; //: Q | undefined
    const e: never = p.p; //: Q
  }
}
export function nonNull(box: Box) {
  if (box.w!?.kind === "a") {
    const q: never = null! as typeof box.w; //: { kind: "a"; n: number; } | undefined
    const e: never = box.w; //: { kind: "a"; n: number; }
  }
}
export function deep(d: { b?: Box }) {
  if (d.b?.w?.kind === "a") {
    const q: never = null! as typeof d.b; //: Box | undefined
    const e: never = d.b; //: Box
    const r: never = null! as typeof d.b.w; //: { kind: "a"; n: number; } | undefined // TS2532: Object is possibly 'undefined'.
    const f: never = d.b.w; //: { kind: "a"; n: number; }
  }
}
// The walk for a name goes on where a function starts. The walk for an access stops there.
export function inAnArrow(box: Box) {
  if (box.w?.kind === "a") {
    return () => {
      const q: never = null! as typeof box.w; //: { kind: "a"; n: number; } | undefined
      const e: never = box.w; //: W | undefined
    };
  }
}
// A name is no constant reference, so a test that a constant holds does not narrow it.
export function constant(o: { readonly w?: W }) {
  const ok = o.w?.kind === "a";
  if (ok) {
    const q: never = null! as typeof o.w; //: W | undefined
    const e: never = o.w; //: { kind: "a"; n: number; }
  }
}
export function constantWithoutAChain(o: { readonly w: W }) {
  const ok = o.w.kind === "a";
  if (ok) {
    const q: never = null! as typeof o.w; //: W
    const e: never = o.w; //: { kind: "a"; n: number; }
  }
}
// A union of ten object types has a map from the values of a property to its members. What the map has for the value
// is the answer, for the name too.
type Ten = W | { kind: "c" } | { kind: "d" } | { kind: "e" } | { kind: "f" } | { kind: "g" } | { kind: "h" } | { kind: "i" } | { kind: "j" };
export function tenMembers(box: { w?: Ten }) {
  if (box.w?.kind === "a") {
    const q: never = null! as typeof box.w; //: { kind: "a"; n: number; }
    const e: never = box.w; //: { kind: "a"; n: number; }
  }
}
// A chain that is the whole condition also tests box.w for presence, and that test narrows the name too.
export function truthy(box: Box) {
  if (box.w?.kind) {
    const q: never = null! as typeof box.w; //: W
    const e: never = box.w; //: W
  }
}
export function present(box: Box) {
  if (box.w) {
    const q: never = null! as typeof box.w; //: W
    const e: never = box.w; //: W
  }
}
// The name in "typeof w" is an identifier like any other.
export function identifier(w: W | undefined) {
  if (w?.kind === "a") {
    const q: never = null! as typeof w; //: { kind: "a"; n: number; }
    const e: never = w; //: { kind: "a"; n: number; }
  }
}
// Behind ?. the expression in front of it is not undefined. That test names the expression itself, so it narrows the
// name in the key too.
type Config = { theme?: { light: string; dark: string }; color?: number };
export function keyBehindTheRoot(item: Config, theme: string) {
  const color = item.theme?.[theme as keyof typeof item.theme] || item.color;
  const r: never = color; //: string | number | undefined
}
`,
  "this.ts": `type U = { kind: "a"; n: number } | { kind: "b"; s: string };

// The name can begin with "this".
export class C {
  w?: U;
  property() {
    if (this.w?.kind === "a") {
      const q: never = null! as typeof this.w; //: { kind: "a"; n: number; } | undefined
      const e: never = this.w; //: { kind: "a"; n: number; }
    }
  }
}
// The walk for a name goes on where any function starts.
export function propertyInAFunction(this: { w: U }) {
  if (this.w.kind !== "a") return;
  return function (this: { w: U }) {
    const q: never = null! as typeof this.w; //: { kind: "a"; n: number; }
    const e: never = this.w; //: U
  };
}
`,
  "invoked.ts": `type U = { kind: "a"; n: number } | { kind: "b"; s: string };
type Box = { w?: U };

// An async function that is called where it stands has a start of another kind. The walk for a name goes on there too.
export function propertyInvokedWhereItStands(box: Box) {
  if (box.w?.kind !== "a") return;
  (async () => {
    const q: never = null! as typeof box.w; //: { kind: "a"; n: number; } | undefined
    const e: never = box.w; //: U | undefined
  })();
}
`,
  "loops.ts": `type W = { kind: "a"; n: number } | { kind: "b"; s: string };
type Box = { w?: W };

// The type at the start of a loop is kept under a key that the name and the expression share. Where the expression asks
// first, the name has its type.
export function expressionFirst(box: Box, n: number) {
  if (box.w === undefined) return;
  while (n--) {
    const e: never = box.w; //: W
    const q: never = null! as typeof box.w; //: W
    box.w = undefined as W | undefined;
    if (box.w?.kind !== "a") return;
  }
}
// The body of these loops always leaves them, so there is one way to the start of the loop, and no type is kept there.
// The chain above does not narrow the name, whichever is read first.
export function loopThatNeverRepeats(box: Box) {
  if (box.w?.kind !== "a") return;
  for (;;) {
    const e: never = box.w; //: { kind: "a"; n: number; }
    const q: never = null! as typeof box.w; //: { kind: "a"; n: number; } | undefined
    break;
  }
}
export function doOnce(box: Box) {
  if (box.w?.kind !== "a") return;
  do {
    const q: never = null! as typeof box.w; //: { kind: "a"; n: number; } | undefined
    const e: never = box.w; //: { kind: "a"; n: number; }
  } while (false);
}
declare function f(): void;
declare const c: boolean;
// One way to the name has a loop, and the other has none. What the walk for the name finds at the test on its way
// through the loop, it does not take for the other way, where the test does not narrow a name.
export function loopOnOneWay(box: Box) {
  if (box.w?.kind === "a") {
    if (c) {
      while (c) {}
    }
    const q: never = null! as typeof box.w; //: { kind: "a"; n: number; } | undefined
  }
}
export function loopOnOneWayAfterTheExpression(box: Box) {
  if (box.w?.kind === "a") {
    if (c) {
      while (c) {}
    }
    const e: never = box.w; //: { kind: "a"; n: number; }
    const q: never = null! as typeof box.w; //: { kind: "a"; n: number; } | undefined
  }
}
// The same for a test in the loop, which the walk passes again when it goes round the loop.
export function testInTheLoop(box: { w?: W | null }, n: number) {
  if (box.w === null) return;
  while (n--) {
    x: {
      if (c && box.w) break x;
      if (box.w?.kind === "a") {
        if (c) f();
        break x;
      }
      continue;
    }
    const q: never = null! as typeof box.w; //: W | undefined
  }
}
export function testInTheLoopAskedFromAbove(box: { w?: W | null }, n: number) {
  if (box.w === null) return;
  const early: never = null! as typeof v; //: W | undefined
  while (n--) {
    x: {
      if (c && box.w) break x;
      if (box.w?.kind === "a") {
        if (c) f();
        break x;
      }
      continue;
    }
    var v: typeof box.w = null!;
  }
}
// What the walk finds behind a finally block, it also keeps apart.
export function finallyOnTwoWays(box: Box) {
  if (box.w?.kind !== "a") return;
  try {
    f();
  } finally {
    f();
  }
  if (c) {
    while (c) {}
  }
  const q: never = null! as typeof box.w; //: { kind: "a"; n: number; } | undefined
}
`,
  "far.ts": `type W = { kind: "a"; n: number } | { kind: "b"; s: string };
type Box = { w?: W };
declare function f(): void;
declare const c: boolean;

// Forty branches lie between the loop and the name. A walk that long skips to a node above everything that does not
// concern its reference. The walk for the name still stops at the loop, where it finds the type that the expression left.
export function farBehindALoop(box: Box) {
  if (box.w?.kind !== "a") return;
  while (c) {
    f();
  }
  if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f();
  if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f();
  if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f();
  if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f();
  if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f();
  const e: never = box.w; //: { kind: "a"; n: number; }
  const q: never = null! as typeof box.w; //: { kind: "a"; n: number; }
}
`,
  "many-ways.ts": `type W = { kind: "a"; n: number } | { kind: "b"; s: string };
type Box = { w?: W };
declare function f(): void;
declare const c: boolean;

// Twenty-one ways lead out of the block, and only the first of them has a loop. Where a walk is long and has many ways
// in front of it, it gives those that nothing concerns the type of the first. The walk for the name does not: on the
// first way it has the type that the expression left at the loop, and on the others the chain does not narrow it.
export function manyWaysAroundALoop(box: Box) {
  if (box.w?.kind !== "a") return;
  x: {
    if (c) {
      while (c) {}
      break x;
    }
    if (c) break x; if (c) break x; if (c) break x; if (c) break x; if (c) break x;
    if (c) break x; if (c) break x; if (c) break x; if (c) break x; if (c) break x;
    if (c) break x; if (c) break x; if (c) break x; if (c) break x; if (c) break x;
    if (c) break x; if (c) break x; if (c) break x; if (c) break x; if (c) break x;
  }
  if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f();
  if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f();
  if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f();
  if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f();
  if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f(); if (c) f();
  const e: never = box.w; //: { kind: "a"; n: number; }
  const q: never = null! as typeof box.w; //: { kind: "a"; n: number; } | undefined
}
`,
  "calls.ts": `type A = { kind: "a"; is(x: unknown): x is string };
type B = { kind: "b"; is(x: unknown): x is number };
type Box = { w?: A | B };
declare function isA(x: unknown): x is "a";

// The first test narrows the expression box.w to A, and not the name in a query. Whichever of them is checked first, the
// method in the second test is the method of A.
export function queryFirst(box: Box, y: unknown) {
  if (isA(box.w?.kind) && box.w.is(y)) {
    const q: never = null! as typeof box.w; //: A | B | undefined
    const e: never = y; //: string
  }
}
export function expressionFirst(box: Box, y: unknown) {
  if (isA(box.w?.kind) && box.w.is(y)) {
    const e: never = y; //: string
    const q: never = null! as typeof box.w; //: A | B | undefined
  }
}
`,
  "receivers.ts": `type A = { kind: "a"; is(x: unknown): x is string; me(): this is A };
type B = { kind: "b"; is(x: unknown): x is number; me(): this is B };
type Deep = { a: { w: A | B } };
declare const c: boolean;
declare function get(): A | B;
declare function isA(x: unknown): x is A;

// An assignment to box starts the expression box.a.w over, and not the name in a query. The call has the method of the
// expression, whichever of the two is checked first.
export function queryFirst(box: Deep, other: Deep, y: unknown) {
  if (box.a.w.kind !== "a") return;
  box = other;
  if (box.a.w.is(y)) {
    const q: never = null! as typeof box.a.w; //: A
    const e: never = y; //: string | number
  }
}
// A call keeps the signature of its method from the first walk that asks for it. In a loop that is the method of the
// type at the entry of the loop, for the name as for the expression.
export function queryFirstInALoop(o: { w: A | B }, n: number) {
  if (!isA(o.w)) throw 0;
  while (n--) {
    if (!o.w.me()) continue;
    const q: never = null! as typeof o.w; //: A
    const e: never = o.w; //: A
    if (c) o.w = get();
  }
}
export function expressionFirstInALoop(o: { w: A | B }, n: number) {
  if (!isA(o.w)) throw 0;
  while (n--) {
    if (!o.w.me()) continue;
    const e: never = o.w; //: A
    const q: never = null! as typeof o.w; //: A
    if (c) o.w = get();
  }
}
// The walk for the name is the first to ask, and the walk for the expression in the other clause has what it left.
type U1 = { tag: 1; is(): this is { tag: 1; p: 1 } };
type U2 = { tag: 2; is(): boolean };
export function queryFirstInAClause(o: { w: U1 | U2 }) {
  switch (true) {
    case o.w.tag === 1 && !o.w.is(): {
      const q: never = null! as typeof o.w; //: U1
      break;
    }
    default: {
      const e: never = o.w; //: U2 | (U1 & { tag: 1; p: 1; })
    }
  }
}
// Only undefined is left of box.w, so box.w! has the declared type, and the call has a method of that type. Nothing is
// left of box.w behind it.
export function afterANonNullAssertion(box: { w: A | B | undefined }) {
  if (box.w !== undefined) return;
  if (box.w!.me()) {
    const e: never = box.w;
    const q: never = null! as typeof box.w;
  }
  if (box.w!?.me() === true) {
    const e: never = box.w;
    const q: never = null! as typeof box.w;
  }
}
// The call has the signature of its callee, whichever of the receiver and the argument is read first.
export function receiverThenArgument(box: { w: A | B | undefined }, y: unknown) {
  if (box.w !== undefined) return;
  if (box.w!.is(y)) {
    const e: never = box.w; //: undefined
    const r: never = y; //: string | number
  }
}
export function argumentThenReceiver(box: { w: A | B | undefined }, y: unknown) {
  if (box.w !== undefined) return;
  if (box.w!.is(y)) {
    const r: never = y; //: string | number
    const e: never = box.w; //: undefined
  }
}
export function onlyNullIsLeft(box: { w: A | B | null }, y: unknown) {
  if (box.w !== null) return;
  if (box.w!.is(y)) {
    const e: never = box.w; //: null
    const r: never = y; //: string | number
  }
}
export function receiverIsAnIdentifier(w: A | B | undefined, y: unknown) {
  if (w !== undefined) return;
  if (w!.is(y)) {
    const e: never = w; //: undefined
    const r: never = y; //: string | number
  }
  if (w!.me()) {
    const e: never = w;
  }
}
// A valid program: the argument is a string or a number for the second call.
declare function take(k: "a" | "b", s: string | number): void;
export function argumentOfTheNextCall(y: unknown) {
  let w: A | B | undefined = undefined;
  [1].forEach(() => {
    w = get();
  });
  if (w!.is(y)) take(w!.kind, y);
}
// A loop lies between the call and the name, and the walk for the name gets to the call through the start of a
// function. Its type there is not the type of the callee's object, so it asks for the signature as tsgo does.
export function callAboveALoop(o: { w: A | B }, y: unknown) {
  if (o.w.kind !== "a") throw 0;
  return () => {
    if (!o.w.is(y)) throw 0;
    const e: never = y; //: string | number
    while (c) {
      const q = null! as typeof o.w;
      if (c) return q;
    }
    throw 0;
  };
}
`,
  "keys.ts": `declare class C {
  c: 1;
}
type A = { b: { c: unknown }; p?: { [s: string]: { c: unknown } } } & { [s: string]: { b: { c: unknown } } };

// The name that [k] has depends on the type of k, which depends on the query: a cycle. The walk for the query does not
// ask for a key below a link of the chain. In keyOfALink the key is a link, and the walk for the expression a asks.
// microsoft/TypeScript#65045 (after 7.1.0-beta) asks for no key where the reference is no access expression: with it,
// the last two functions have no cycle, and Key is "y".
export function keyBelowALink(a: A) {
  for (;;) {
    const k: Key = null!;
    if (!(a[k].b?.c instanceof C)) continue;
    type Key = typeof a.b extends undefined ? "x" : "y";
    const q: never = null! as Key; //: "y"
  }
}
export function keyOfALink(a: A) {
  for (;;) {
    const k: Key = null!;
    if (!(a.p?.[k].c instanceof C)) continue;
    type Key = typeof a.b extends undefined ? "x" : "y"; // TS2456: Type alias 'Key' circularly references itself.
    const q: never = null! as Key; //: any
  }
}
declare namespace N {
  let b: { c: unknown };
  let p: { [s: string]: { c: unknown } } | undefined;
}
// A namespace is not narrowed, so the walk for the name N.b is the only one that passes the test. It asks for the name
// of a key that is a link of the chain.
export function keyOfALinkBesideANamespace() {
  const k: Key = null!;
  if (!(N.p?.[k].c instanceof C)) return;
  type Key = typeof N.b extends undefined ? "x" : "y"; // TS2456: Type alias 'Key' circularly references itself.
  const q: never = null! as Key; //: any
}
`,
  "lists.ts": `// A read of the length leaves a list without a type as it is. The name in a query is no such read.
export function lengthInAQuery() {
  let x = []; // TS7034: Variable 'x' implicitly has type 'any[]' in some locations where its type cannot be determined.
  let n: typeof x.length = 0; // TS7005: Variable 'x' implicitly has an 'any[]' type.
  x.push(1);
  return [x, n];
}
export function lengthInAnExpression() {
  let x = [];
  let n = x.length;
  x.push(1);
  return [x, n];
}
`,
  "checked.js": `export class K {
  /** @param {{ k: 1, n: number } | { k: 2, s: string } | undefined} v */
  constructor(v) {
    this.x = v;
    if (this.x?.k === 1) {
      /** @type {typeof this.x} */
      const queried = /** @type {any} */ (null);
      /** @type {never} */
      const q = queried; //: { k: 1; n: number; } | undefined
      /** @type {never} */
      const e = this.x; //: { k: 1; n: number; }
    }
  }
}
// An assignment to the object of an access starts the access over. The name in a query is no access.
export class Reassigned {
  /** @param {Reassigned} other */
  constructor(other) {
    this.x = 1;
    other.x = "s";
    other = this;
    /** @type {typeof other.x} */
    const queried = /** @type {any} */ (null);
    /** @type {never} */
    const q = queried; //: string
    /** @type {never} */
    const e = other.x; //: any
  }
}
/**
 * @param {never} v
 * @returns {"k"}
 */
function take(v) {
  return "k";
}
// The computed name of a method is inside the method, and the walk for a name goes on where the method starts.
export class InAComputedName {
  constructor() {
    this.x = 1;
    const ofAName = {
      [take(/** @type {typeof this.x} */ (/** @type {any} */ (null)))]() {}, // TS2345: Argument of type 'number' is not assignable to parameter of type 'never'.
    };
    const ofAnExpression = {
      [take(this.x)]() {}, // TS2345: Argument of type 'undefined' is not assignable to parameter of type 'never'.
    };
  }
}
`,
};
const queriesConfig =
  '{ "compilerOptions": { "strict": true, "noEmit": true, "types": [], "lib": ["es2022"], "allowJs": true, "checkJs": true } }\n';

/** The errors of each file that `bun check` reports in `dir`, as `line: TS…: message`, without what explains a message. */
async function errorsByFile(dir: string, ...flags: string[]) {
  const { stdout, exitCode } = await run([bunExe(), "check", ...flags], dir);
  const errors: Record<string, string[]> = {};
  for (const [, file, line, error] of stdout.matchAll(/^(\S+)\((\d+),\d+\): error (TS\d+: .*)$/gm)) {
    (errors[file] ??= []).push(`${line}: ${error}`);
  }
  return { errors, exitCode };
}

/** The errors that the comments of `files` ask for. */
function errorsInComments(files: Record<string, string>) {
  const errors: Record<string, string[]> = {};
  for (const [file, text] of Object.entries(files)) {
    text.split("\n").forEach((line, index) => {
      for (const [, type, other] of line.matchAll(/\/\/(?:: (.+?)| (TS\d+: .+?))(?= \/\/ TS\d+: |$)/g)) {
        const error = other ?? `TS2322: Type '${type}' is not assignable to type 'never'.`;
        (errors[file] ??= []).push(`${index + 1}: ${error}`);
      }
    });
  }
  return errors;
}

test.concurrent("a test narrows the name of a type query where TypeScript narrows it", async () => {
  using dir = tempDir("check-narrowing-of-type-queries", { "tsconfig.json": queriesConfig, ...queries });
  expect(await errorsByFile(String(dir))).toEqual({ errors: errorsInComments(queries), exitCode: 1 });
});

// `bun check --aot` reports the errors of the TypeScript files as a compile build finds them.
test.concurrent("a compile build narrows the name of a type query as a check does", async () => {
  using dir = tempDir("check-narrowing-of-type-queries-aot", { "tsconfig.json": queriesConfig, ...queries });
  const { "checked.js": _, ...typed } = queries;
  expect(await errorsByFile(String(dir), "--aot", ...Object.keys(typed))).toEqual({
    errors: errorsInComments(typed),
    exitCode: 1,
  });
});

// TypeScript is the oracle where it is installed, also under the options that change what a test leaves of a type.
test.concurrent
  .skipIf(!tsc)
  .each([
    {},
    { strict: false },
    { strictNullChecks: false },
    { noImplicitAny: false },
    { strictPropertyInitialization: false },
    { exactOptionalPropertyTypes: true },
  ])("tsc reports the same for the programs with type queries, with %j", async options => {
  const config = JSON.parse(queriesConfig);
  Object.assign(config.compilerOptions, options);
  const files = { "tsconfig.json": JSON.stringify(config), ...queries };
  using dir = tempDir("check-narrowing-of-type-queries-tsc", files);
  const root = String(dir);
  const [theirs, ours, onOneThread] = await Promise.all([
    linesOf([tsc!, "-p", ".", "--pretty", "false", "--singleThreaded"], root, root),
    linesOf([bunExe(), "check"], root, root),
    linesOf([bunExe(), "check", "--threads=1"], root, root),
  ]);
  expect(theirs.length).toBeGreaterThan(50);
  expect({ ours, onOneThread }).toEqual({ ours: theirs, onOneThread: theirs });
});

// Above a loop the walk for a name does not look up what it found below. In a function this long it then nests more
// than the 2,000 calls at which TypeScript reports TS2563, where the walk for the expression nests 1,000. It is made
// again as that walk, and has its type: tsc says '{ kind: "a"; n: number; } | undefined' here.
test.concurrent("a type query reports no TS2563 in a function where the expression reports none", async () => {
  const rows = (count: number) => Array.from({ length: count }, () => "if (more()) v = 1;").join("\n");
  const source = `type W = { kind: "a"; n: number } | { kind: "b"; s: string };
declare function more(): boolean;
export function f(box: { w?: W }) {
  let v = 0;
  if (box.w?.kind !== "a") return;
${rows(1100)}
  if (more()) {
  } else {
${rows(1000)}
    while (more()) v = 2;
  }
  const q: never = null! as typeof box.w; //: { kind: "a"; n: number; }
}
`;
  using dir = tempDir("check-type-query-in-a-long-function", { "tsconfig.json": queriesConfig, "a.ts": source });
  expect(await errorsByFile(String(dir))).toEqual({ errors: errorsInComments({ "a.ts": source }), exitCode: 1 });
});

// Places where `bun check` does not follow tsc. The comments say what tsc 7.0.2 and 7.1.0-beta report.
test.concurrent(
  "a type query has the type of the expression at a loop, and `typeof this` is narrowed as the keyword",
  async () => {
    const source = `type W = { kind: "a"; n: number } | { kind: "b"; s: string };
type Box = { w?: W };
declare function next(): W | undefined;
declare function log(x: unknown): void;
declare const c: boolean;
// TypeScript keeps one type per loop for box.w and for the name in the query, from whichever it checks first. Here that
// is the name, which the chain does not narrow, so tsc says "W | undefined" for both. From the start of a loop on,
// bun check narrows the name as it narrows the expression, because it checks files in parallel and cannot tell which
// of the two TypeScript checks first.
export function queryFirstInALoop(box: Box, n: number) {
  if (box.w === undefined) return;
  while (n--) {
    const q: never = null! as typeof box.w; //: W
    const e: never = box.w; //: W
    box.w = undefined as W | undefined;
    if (box.w?.kind !== "a") return;
  }
}
// The same where the loop has nothing to do with box.w: the name is the first at that loop, and tsc says
// '{ kind: "a"; n: number; } | undefined'. So a loop between the chain and the name leaves the name as it was before
// there were rules for a name.
export function behindAnotherLoop(box: Box, xs: number[]) {
  if (box.w?.kind !== "a") return;
  for (const x of xs) log(x);
  const q: never = null! as typeof box.w; //: { kind: "a"; n: number; }
}
// tsc checks the call first, and that asks for the type of q when no statement of the loop has been checked. The walk
// that finds the type of a loop also finds, on another way to the loop, what it left on its first pass, when the loop
// had only the type of its entry: tsc says '{ kind: "a"; n: number; }'. With the call below the function it says "W". bun
// check says "W" for both, so that the type does not depend on which file asks first.
export const fromAbove: never = calledFromAbove({}); //: W
function calledFromAbove(box: Box) {
  if (box.w?.kind !== "a") throw 0;
  while (c) {
    log(box.w?.kind);
    if (!box.w) continue;
    const q = null! as typeof box.w;
    if (c) return q;
    box.w = next();
  }
  throw 0;
}
// In its constructor, this.w starts as "W | null | undefined" and the name in a query as "W | null", so tsc keeps two
// types for that loop and the name is always the first to ask for its own: tsc says '{ kind: "a"; n: number; }' from the
// first pass.
export class InAConstructor {
  w: W | null;
  constructor(v: W | null) {
    this.w = v;
    if (this.w?.kind !== "a") throw 0;
    while (c) {
      log(this.w?.kind);
      if (!this.w) continue;
      const q: never = null! as typeof this.w; //: W
      if (c) break;
      this.w = next() ?? null;
    }
  }
}
// In a query "this" is an identifier for tsc, and no keyword. The chain does not contain it: tsc says
// '{ kind: "a"; n: number; } | undefined'.
export function thisBehindAChain(this: W | undefined) {
  if (this?.kind === "a") {
    const q: never = null! as typeof this; //: { kind: "a"; n: number; }
  }
}
// The walk for it goes on where the function starts and finds the test of the other "this": tsc says
// '{ kind: "a"; n: number; }'.
export function thisInAFunction(this: W) {
  if (this.kind !== "a") return;
  return function (this: W) {
    const q: never = null! as typeof this; //: W
  };
}
// To compare it with the x of the chain, tsc looks "this" up as a name, and a method has no variable of that name: it
// also reports "TS2304: Cannot find name 'this'" here.
export class C {
  m(x?: { kind: "a" }) {
    if (x?.kind === "a") {
      const q: never = null! as typeof this; //: this
    }
  }
}
`;
    // For tsc the name in the query is no read of the property, so the value does not refer to what it is assigned
    // to, and tsc also reports "TS7022: 'p' implicitly has type 'any'" at the assignment.
    const checked = `export class D {
  m() {
    this.p = /** @type {typeof this.p} */ (/** @type {any} */ (1));
  }
  n() {
    /** @type {never} */
    const e = this.p; //: any
  }
}
`;
    const files = { "a.ts": source, "checked.js": checked };
    using dir = tempDir("check-type-queries-unlike-tsc", { "tsconfig.json": queriesConfig, ...files });
    expect(await errorsByFile(String(dir))).toEqual({ errors: errorsInComments(files), exitCode: 1 });
  },
);
