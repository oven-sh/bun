// The name of a property that an `#x` declares. TypeScript prints `#x`, suggests it and lets it be read only if the value
// declaration of the property's symbol is a class element with that name. Everything else has the name of the symbol,
// which has the id of the class in it: `\uFFFD#1@#x` in a message, and `"__#private@#x"` in a printed type.
import { expect, test } from "bun:test";
import { bunExe, tempDir } from "harness";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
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

const project = (files: Record<string, string>) =>
  tempDir("check-names-of-private-properties", { "tsconfig.json": tsconfig, ...files });

/** What `bun check` prints for the project in `dir`. */
async function check(dir: { toString(): string }, args: string[] = []) {
  const { stdout, exitCode } = await run([bunExe(), "check", "--no-pretty", ...args], String(dir), env);
  return { stdout: stdout.trimEnd(), exitCode };
}

const list = (count: number, item: (i: number) => string, separator: string) =>
  Array.from({ length: count }, (_, i) => item(i)).join(separator);
// Nine classes with an `#x`. In a file after `a.ts` the binder reaches them first, so that the id of a class in
// `a.ts` has two digits.
const nineClasses = list(9, i => `export class P${i} { #z = 1 }\n`, "");

// TypeScript 7.0 and 7.1 give a property of a reverse mapped type the declarations of the `#x` it is inferred from, and
// no value declaration (`resolveReverseMappedTypeMembers`). microsoft/TypeScript#65928 removes such a property. Until
// a TypeScript with it is pinned, this is what is printed for one: `getPropertyNameNodeForSymbol` copies the `#x`
// only of a value declaration, and otherwise prints the name of the symbol, where `#private` stands for the id of
// the class. `ast.SymbolName` is that name with the id: it's the argument of TS4094, and its length is what counts
// toward the limit of a printed type. `getCandidateName` never suggests it, and a spread leaves the property out.
test.concurrent("prints `#x` of a property inferred through a mapped type with the name of its symbol", async () => {
  using dir = project({
    "a.ts": `declare function ro<T>(x: Readonly<T>): T;
declare function partial<T>(x: Partial<T>): T;
declare function boxed<T>(x: { [K in keyof T]: { value: T[K] } }): T;
class E {
  #x = 1;
  y = 2;
  private hidden = 3;
  static #s = "";
  private static count = 4;
  #m() {}
  get #g() { return true; }
  set #g(value) {}
}
class G<T> { #v!: T; w!: T }
const inferred = ro(new E());
export const instance: never = inferred;
export const optional: never = partial(new E());
export const constructor: never = ro(E);
export const generic: never = boxed(null! as { [K in keyof G<string>]: { value: G<string>[K] } });
export const nested: never = ro({ e: ro(new G<1>()) });
export const missing: typeof inferred = { y: 1 };
class K { #abcdef = 1; y = 2; z = 3 }
class L { #abcdef = 1; y = 2; z = 3 }
const r = ro(new K());
export const read = r.abcdef;
export const indexed = r["abcdef"];
export const written: typeof r = { y: 1, z: 2, abcdef: 3 };
export const other: typeof r = new L();
export const spread: never = { ...r };
declare const Base: new () => typeof r;
export class D extends Base { override abcdef = 1 }
class Long {
  #a = 1;
  #b = 2;
  res = { ${list(24, i => `p${i}: ${i}`, ", ")} };
}
export const long: never = ro(new Long());
`,
    "b.ts": nineClasses,
  });
  const { stdout, exitCode } = await check(dir);
  expect(stdout).toMatchInlineSnapshot(`
    "a.ts(16,14): error TS2322: Type '{ "__#private@#x": number; y: number; "__#private@#m": () => void; "__#private@#g": boolean; }' is not assignable to type 'never'.
    a.ts(17,14): error TS2322: Type '{ "__#private@#x": number; y: number; "__#private@#m": () => void; "__#private@#g": boolean; }' is not assignable to type 'never'.
    a.ts(18,14): error TS2322: Type '{ "__#private@#s": string; prototype: E; }' is not assignable to type 'never'.
    a.ts(19,14): error TS2322: Type '{ w: string; }' is not assignable to type 'never'.
    a.ts(20,14): error TS2322: Type '{ e: { "__#private@#v": 1; w: 1; }; }' is not assignable to type 'never'.
    a.ts(21,14): error TS2739: Type '{ y: number; }' is missing the following properties from type '{ "__#private@#x": number; y: number; "__#private@#m": () => void; "__#private@#g": boolean; }': #x, #m, #g
    a.ts(25,23): error TS2339: Property 'abcdef' does not exist on type '{ "__#private@#abcdef": number; y: number; z: number; }'.
    a.ts(26,24): error TS7053: Element implicitly has an 'any' type because expression of type '"abcdef"' can't be used to index type '{ "__#private@#abcdef": number; y: number; z: number; }'.
      Property 'abcdef' does not exist on type '{ "__#private@#abcdef": number; y: number; z: number; }'.
    a.ts(27,48): error TS2353: Object literal may only specify known properties, and 'abcdef' does not exist in type '{ "__#private@#abcdef": number; y: number; z: number; }'.
    a.ts(28,14): error TS2741: Property '#abcdef' is missing in type 'L' but required in type '{ "__#private@#abcdef": number; y: number; z: number; }'.
    a.ts(29,14): error TS2322: Type '{ y: number; z: number; }' is not assignable to type 'never'.
    a.ts(31,40): error TS4113: This member cannot have an 'override' modifier because it is not declared in the base class '{ "__#private@#abcdef": number; y: number; z: number; }'.
    a.ts(37,14): error TS2322: Type '{ "__#private@#a": number; "__#private@#b": number; res: { p0: number; p1: number; p2: number; p3: number; p4: number; p5: number; p6: number; p7: number; p8: number; p9: number; p10: number; p11: number; p12: number; p13: number; ... 9 more ...; p23: number; }; }' is not assignable to type 'never'."
  `);
  expect(exitCode).toBe(1);

  using declarations = project({
    "a.ts": `class First { #f = 1 }
declare function ro<T>(x: Readonly<T>): T;
export const C = class { #p = 1; q = 2 };
export const inferred = ro(new C());
export function f() { return ro(new C()); }
`,
    "b.ts": nineClasses,
  });
  const reported = await check(declarations, ["--declaration", "true"]);
  expect(reported.stdout).toBe(
    [
      `a.ts(3,14): error TS4094: Property '#p' of exported anonymous class type may not be private or protected.`,
      `a.ts(4,14): error TS4094: Property '\ufffd#11@#p' of exported anonymous class type may not be private or protected.`,
      `a.ts(5,17): error TS4094: Property '\ufffd#11@#p' of exported anonymous class type may not be private or protected.`,
    ].join("\n"),
  );
  expect(reported.exitCode).toBe(1);

  using attributes = project({
    "tsconfig.json": JSON.stringify({
      compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, jsx: "preserve" },
    }),
    "jsx.d.ts": `declare namespace JSX {\n  interface Element {}\n  interface IntrinsicElements {}\n}\n`,
    "a.tsx": `declare function ro<T>(x: Readonly<T>): T;
class K { #abcdef = 1; y = 2 }
const r = ro(new K());
declare function Inferred(props: typeof r): JSX.Element;
export const inferred = <Inferred y={1} abcdef={2} />;
export const spread = <Inferred {...r} />;
`,
  });
  const elements = await check(attributes);
  expect(elements.stdout).toMatchInlineSnapshot(`
    "a.tsx(5,41): error TS2322: Type '{ y: number; abcdef: number; }' is not assignable to type '{ "__#private@#abcdef": number; y: number; }'.
      Property 'abcdef' does not exist on type '{ "__#private@#abcdef": number; y: number; }'.
    a.tsx(6,24): error TS2741: Property '#abcdef' is missing in type '{ y: number; }' but required in type '{ "__#private@#abcdef": number; y: number; }'."
  `);
  expect(elements.exitCode).toBe(1);
});

// A spread keeps a property's symbol, and with it the value declaration. `as const` makes a readonly copy of it, and an
// intersection makes one symbol of two declarations (`getSpreadSymbol`, `createUnionOrIntersectionProperty`): neither
// has a value declaration, so the name of the symbol is printed.
test.concurrent(
  "prints `#x` of a property that a spread or an intersection has copied with the name of its symbol",
  async () => {
    using dir = project({
      "a.ts": `class C {
  #c = 1;
  m(declared: { #é(): number; y: number }, other: { get #é(): string; set #é(value: string); z: number }) {
    const copy = { ...declared };
    const constant = { ...declared } as const;
    const both: typeof declared & typeof other = null!;
    const merged = { ...both };
    const a: never = declared;
    const b: never = copy;
    const c: never = constant;
    const d: never = merged;
    const e: never = (x: typeof constant) => x;
  }
}
`,
    });
    const { stdout, exitCode } = await check(dir);
    expect(stdout).toMatchInlineSnapshot(`
    "a.ts(8,11): error TS2322: Type '{ #é(): number; y: number; }' is not assignable to type 'never'.
    a.ts(9,11): error TS2322: Type '{ #é(): number; y: number; }' is not assignable to type 'never'.
    a.ts(10,11): error TS2322: Type '{ readonly "__#private@#\\u00E9": () => number; readonly y: number; }' is not assignable to type 'never'.
    a.ts(11,11): error TS2322: Type '{ "__#private@#\\u00E9": (() => number) & string; y: number; z: number; }' is not assignable to type 'never'.
    a.ts(12,11): error TS2322: Type '(x: { readonly "__#private@#\\u00E9": () => number; readonly y: number; }) => { readonly "__#private@#\\u00E9": () => number; readonly y: number; }' is not assignable to type 'never'."
  `);
    expect(exitCode).toBe(1);
  },
);

// `isSpreadableProperty` leaves out only what a class declares, so a spread keeps an `#x` that a type literal or an
// object literal declares. `getSpreadSymbol` returns the symbol itself unless it is readonly or a set accessor alone:
// then the copy has no value declaration, and the name of the symbol is printed.
test.concurrent("keeps an `#x` that no class declares in a spread", async () => {
  using dir = project({
    "a.ts": `class C {
  #c = 1;
  m(
    getter: { get #x(): number; y: number },
    setter: { set #x(value: number); y: number },
    pair: { get #x(): number; set #x(value: number); y: number },
    method: { #x(): number; y: number },
    property: { #x: number; y: number },
  ) {
    const a: never = { ...getter };
    const b: never = { ...setter };
    const c: never = { ...pair };
    const d: never = { ...method };
    const e: never = { ...property };
    const f: typeof getter = { ...getter };
    const g: typeof method = { ...method };
    const literal = { get #x() { return 1; }, y: 2 };
    const h: never = { ...literal };
    const methodLiteral = { #x() { return 1; }, y: 2 };
    const i: never = { ...methodLiteral };
  }
}
export { C };
`,
  });
  const { stdout, exitCode } = await check(dir);
  expect(stdout).toMatchInlineSnapshot(`
    "a.ts(8,17): error TS18016: Private identifiers are not allowed outside class bodies.
    a.ts(10,11): error TS2322: Type '{ "__#private@#x": number; y: number; }' is not assignable to type 'never'.
    a.ts(11,11): error TS2322: Type '{ "__#private@#x": undefined; y: number; }' is not assignable to type 'never'.
    a.ts(12,11): error TS2322: Type '{ #x: number; y: number; }' is not assignable to type 'never'.
    a.ts(13,11): error TS2322: Type '{ #x(): number; y: number; }' is not assignable to type 'never'.
    a.ts(14,11): error TS2322: Type '{ #x: number; y: number; }' is not assignable to type 'never'.
    a.ts(17,27): error TS18016: Private identifiers are not allowed outside class bodies.
    a.ts(18,11): error TS2322: Type '{ "__#private@#x": number; y: number; }' is not assignable to type 'never'.
    a.ts(19,29): error TS18016: Private identifiers are not allowed outside class bodies.
    a.ts(20,11): error TS2322: Type '{ #x(): number; y: number; }' is not assignable to type 'never'."
  `);
  expect(exitCode).toBe(1);
});

// A file that isn't UTF-8 can have a string key with the bytes of the name of an `#x`, which no `#x` declares. tsc
// prints another text for that key, so this compares where the error is and which one it is.
test.concurrent("names a string key that has the bytes of the name of an `#x`", async () => {
  using dir = project({});
  const source = `type R = Record<"\xFE#1@#x" | "y", number>;\ndeclare const r: R;\nexport const n: never = { ...r };\n`;
  writeFileSync(join(String(dir), "a.ts"), Buffer.from(source, "latin1"));
  const { stdout, exitCode } = await check(dir);
  expect(stdout.replace(/: Type .*/, "")).toBe("a.ts(3,14): error TS2322");
  expect(exitCode).toBe(1);
});

// `ast.SymbolName` is the `#x` only if a class element declares the symbol. Otherwise it's the symbol's own name, with
// the id of the class in it, and that is the length that counts toward the limit of a printed type. The method of a
// type literal is no class element, though its `#x` is what is printed. With an id of one digit, each type would show
// one property more.
test.concurrent("counts the name of the symbol of `#x` where it truncates a type", async () => {
  using dir = project({
    "a.ts": `${list(9, i => `class P${i} { #z = 1 }`, " ")}
class Declared {
  #c = 1;
  m(copied: { #abcdef(): 1; #b(): 2; ${list(40, i => `q${i}: 1`, "; ")} }, declared: { #abc(): 1; #b(): 2; ${list(40, i => `q${i}: 1`, "; ")} }) {
    const copy = { ...copied } as const;
    const a: never = copy;
    const b: never = declared;
  }
}
`,
  });
  const expected = [
    `a.ts(6,11): error TS2322: Type '{ readonly "__#private@#abcdef": () => 1; readonly "__#private@#b": () => 2; readonly q0: 1; readonly q1: 1; readonly q2: 1; readonly q3: 1; readonly q4: 1; readonly q5: 1; readonly q6: 1; readonly q7: 1; ... 31 more ...; readonly q39: 1; }' is not assignable to type 'never'.`,
    `a.ts(7,11): error TS2322: Type '{ #abc(): 1; #b(): 2; q0: 1; q1: 1; q2: 1; q3: 1; q4: 1; q5: 1; q6: 1; q7: 1; q8: 1; q9: 1; q10: 1; q11: 1; q12: 1; q13: 1; q14: 1; q15: 1; q16: 1; q17: 1; q18: 1; q19: 1; q20: 1; q21: 1; q22: 1; q23: 1; q24: 1; q25: 1; q26: 1; q27: 1; q28: 1; ... 10 more ...; q39: 1; }' is not assignable to type 'never'.`,
  ].join("\n");
  const threads = [1, 8];
  for (const { stdout, exitCode } of await Promise.all(threads.map(n => check(dir, ["--threads", String(n)])))) {
    expect(stdout).toBe(expected);
    expect(exitCode).toBe(1);
  }
});

// TS4094 takes `ast.SymbolName` as well: the `#x` of the class expression, and the symbol's own name for a copy of a
// property that a type literal declares. The id counts the classes with an `#x` in the order the binder reaches them:
// the nine of `b.ts`, then `First`, then `C`. For a member with a modifier, which is TS18010, the argument is the
// symbol's own name whatever declares it.
test.concurrent("reports TS4094 with the name of the symbol of an `#x` that no class element declares", async () => {
  using dir = project({
    "a.ts": `class First { #f = 1 }
class C {
  #c = 1;
  static copy(declared: { #p(): number; q: number }) { return { ...declared } as const; }
  static same(declared: { #p(): number; q: number }) { return declared; }
  static both(declared: { #p(): number; q: number } & { #p(): string; r: number }) { return { ...declared }; }
}
export const Anonymous = class { #p = 1; q = 2 };
export const instance = new Anonymous();
export const copy = C.copy(null!);
export function f() { return C.copy(null!); }
export const same = C.same(null!);
export const both = C.both(null!);
// @ts-ignore
export const Modified = class { private #p = 1; q = 2 };
`,
    "b.ts": nineClasses,
  });
  const expected = [
    `a.ts(8,14): error TS4094: Property '#p' of exported anonymous class type may not be private or protected.`,
    `a.ts(9,14): error TS4094: Property '#p' of exported anonymous class type may not be private or protected.`,
    `a.ts(10,14): error TS4094: Property '\ufffd#11@#p' of exported anonymous class type may not be private or protected.`,
    `a.ts(11,17): error TS4094: Property '\ufffd#11@#p' of exported anonymous class type may not be private or protected.`,
    `a.ts(12,14): error TS4094: Property '\ufffd#11@#p' of exported anonymous class type may not be private or protected.`,
    `a.ts(13,14): error TS4094: Property '\ufffd#11@#p' of exported anonymous class type may not be private or protected.`,
    `a.ts(15,14): error TS4094: Property '#p' of exported anonymous class type may not be private or protected.`,
    `a.ts(15,14): error TS4094: Property '\ufffd#13@#p' of exported anonymous class type may not be private or protected.`,
  ].join("\n");
  const threads = [1, 8];
  const runs = threads.map(n => check(dir, ["--declaration", "true", "--threads", String(n)]));
  for (const { stdout, exitCode } of await Promise.all(runs)) {
    expect(stdout).toBe(expected);
    expect(exitCode).toBe(1);
  }
});

// `getCandidateName` takes `ast.SymbolName` too, and a name that starts with 0xFE is never suggested. A property
// without a value declaration isn't another class's `#x` either: it's just missing.
test.concurrent("doesn't suggest or compare an `#x` that no class element declares", async () => {
  using dir = project({
    "a.ts": `class C {
  #c = 1;
  static copy(declared: { #abcdef(): number; y: number }) { return { ...declared } as const; }
}
const r = C.copy(null!);
class F { #abcdef() { return 1; } y = 2 }
export const read = r.abcdef;
export const indexed = r["abcdef"];
export const written: typeof r = { y: 1, abcdef: 3 };
export const other: typeof r = new F();
export const spread: never = { ...r };
declare const Base: new () => typeof r;
export class D extends Base { override abcdef = 1 }
`,
  });
  const { stdout, exitCode } = await check(dir);
  expect(stdout).toMatchInlineSnapshot(`
    "a.ts(7,23): error TS2339: Property 'abcdef' does not exist on type '{ readonly "__#private@#abcdef": () => number; readonly y: number; }'.
    a.ts(8,24): error TS7053: Element implicitly has an 'any' type because expression of type '"abcdef"' can't be used to index type '{ readonly "__#private@#abcdef": () => number; readonly y: number; }'.
      Property 'abcdef' does not exist on type '{ readonly "__#private@#abcdef": () => number; readonly y: number; }'.
    a.ts(9,42): error TS2353: Object literal may only specify known properties, and 'abcdef' does not exist in type '{ readonly "__#private@#abcdef": () => number; readonly y: number; }'.
    a.ts(10,14): error TS2741: Property '#abcdef' is missing in type 'F' but required in type '{ readonly "__#private@#abcdef": () => number; readonly y: number; }'.
    a.ts(11,14): error TS2322: Type '{ "__#private@#abcdef": () => number; y: number; }' is not assignable to type 'never'.
    a.ts(13,40): error TS4113: This member cannot have an 'override' modifier because it is not declared in the base class '{ readonly "__#private@#abcdef": () => number; readonly y: number; }'."
  `);
  expect(exitCode).toBe(1);
});

// A property access suggests the `#x` of a class where it can be read, and names it as the class does. The suggestion
// for an element access or for a property of an object literal is the symbol's own name
// (`getSuggestionForNonexistentProperty`). A property with the name "#x" is no `#x`, in the target or in the source
// (`reportUnmatchedProperty`).
test.concurrent(
  "suggests an `#x` of a class by `#x` for a property access and by the name of its symbol otherwise",
  async () => {
    using dir = project({
      "a.ts": `class First { #f = 1 }
class K {
  #abcdef = 1;
  y = 2;
  inside() { return this.abcdef; }
  misspelled() { return this.#abcdeg; }
}
declare const k: K;
export const read = k.abcdef;
export const indexed = k["abcdef"];
export const written: K = { y: 1, abcdef: 2 };
export class D extends K { override abcdef = 1 }
class Q { #x = 1 }
class S { "#x" = 1 }
export const quoted: { "#x": number } = new Q();
export const unquoted: Q = new S();
export const another: Q = new (class { #x = 2 })();
`,
      "b.ts": nineClasses,
    });
    const expected = [
      `a.ts(5,26): error TS2551: Property 'abcdef' does not exist on type 'K'. Did you mean '#abcdef'?`,
      `a.ts(6,30): error TS2551: Property '#abcdeg' does not exist on type 'K'. Did you mean '#abcdef'?`,
      `a.ts(9,23): error TS2339: Property 'abcdef' does not exist on type 'K'.`,
      `a.ts(10,26): error TS2551: Property 'abcdef' does not exist on type 'K'. Did you mean '\ufffd#11@#abcdef'?`,
      `a.ts(11,35): error TS2561: Object literal may only specify known properties, but 'abcdef' does not exist in type 'K'. Did you mean to write '\ufffd#11@#abcdef'?`,
      `a.ts(12,37): error TS4117: This member cannot have an 'override' modifier because it is not declared in the base class 'K'. Did you mean '#abcdef'?`,
      `a.ts(15,14): error TS2741: Property '"#x"' is missing in type 'Q' but required in type '{ "#x": number; }'.`,
      `a.ts(16,14): error TS2741: Property '#x' is missing in type 'S' but required in type 'Q'.`,
      `a.ts(17,14): error TS2322: Type '(Anonymous class)' is not assignable to type 'Q'.`,
      `  Property '#x' in type '(Anonymous class)' refers to a different member that cannot be accessed from within type 'Q'.`,
    ].join("\n");
    const threads = [1, 8];
    for (const { stdout, exitCode } of await Promise.all(threads.map(n => check(dir, ["--threads", String(n)])))) {
      expect(stdout).toBe(expected);
      expect(exitCode).toBe(1);
    }
  },
);

// `isPropertyAccessible`: the `#x` of a class element is suggested inside the class around its declaration, and not in
// an optional chain. An accessor of a type literal or of an interface is such an element, by the kind of its node.
// A class of another file isn't that class.
test.concurrent("suggests an `#x` only inside the class around its declaration", async () => {
  using dir = project({
    "a.ts": `class C {
  #c = 1;
  static lit(): { get #getter(): number; y: number } { return null!; }
  inside(l: { get #abcdef(): number; set #abcdef(value: number); y: number }) {
    const a = C.lit().getter;
    const b = l.abcdef;
    const c = l?.abcdef;
    interface I { get #member(): string; z: number }
    const i: I = null!;
    const d = i.member;
    class Inner {
      n() { return [C.lit().getter, l.abcdef, i.member]; }
    }
    return [a, b, c, d, Inner];
  }
}
class Other {
  m() { return C.lit().getter; }
}
export const outside = C.lit().getter;
export { C, Other };
`,
    "b.ts": `import { C } from "./a";
class Elsewhere {
  m() { return C.lit().getter; }
}
class Second {
  m() { return C.lit().getter; }
}
export { Elsewhere, Second };
`,
  });
  const { stdout, exitCode } = await check(dir);
  expect(stdout).toMatchInlineSnapshot(`
    "a.ts(5,23): error TS2551: Property 'getter' does not exist on type '{ readonly #getter: number; y: number; }'. Did you mean '#getter'?
    a.ts(6,17): error TS2551: Property 'abcdef' does not exist on type '{ #abcdef: number; y: number; }'. Did you mean '#abcdef'?
    a.ts(7,18): error TS2339: Property 'abcdef' does not exist on type '{ #abcdef: number; y: number; }'.
    a.ts(10,17): error TS2551: Property 'member' does not exist on type 'I'. Did you mean '#member'?
    a.ts(12,29): error TS2551: Property 'getter' does not exist on type '{ readonly #getter: number; y: number; }'. Did you mean '#getter'?
    a.ts(12,39): error TS2551: Property 'abcdef' does not exist on type '{ #abcdef: number; y: number; }'. Did you mean '#abcdef'?
    a.ts(12,49): error TS2551: Property 'member' does not exist on type 'I'. Did you mean '#member'?
    a.ts(18,24): error TS2339: Property 'getter' does not exist on type '{ readonly #getter: number; y: number; }'.
    a.ts(20,32): error TS2339: Property 'getter' does not exist on type '{ readonly #getter: number; y: number; }'.
    b.ts(3,24): error TS2339: Property 'getter' does not exist on type '{ readonly #getter: number; y: number; }'.
    b.ts(6,24): error TS2339: Property 'getter' does not exist on type '{ readonly #getter: number; y: number; }'."
  `);
  expect(exitCode).toBe(1);
});

// `createUnionOrIntersectionProperty`: the property of a union has a value declaration only if its members share one.
// If each member declares the `#x` itself, the property has the name of the symbol, which is no candidate.
test.concurrent("suggests an `#x` of a union only if its members share the declaration", async () => {
  using dir = project({
    "a.ts": `class C {
  #c = 1;
  m(
    a: { get #abcdef(): number; y: 1 },
    b: { get #abcdef(): string; y: 2 },
    separately: typeof a | typeof b,
    once: typeof a | (typeof a & { w: 1 }),
  ) {
    separately.abcdef;
    separately["abcdef"];
    once.abcdef;
    once["abcdef"];
    const written: typeof a | typeof b = { y: 1, abcdef: 2 };
  }
}
class K {
  #abcdef = 1;
  y = 2;
  m(u: K | (K & { w: 1 })) {
    u.abcdef;
    u["abcdef"];
  }
}
export { C, K };
`,
  });
  const expected = [
    `a.ts(9,16): error TS2339: Property 'abcdef' does not exist on type '{ readonly #abcdef: number; y: 1; } | { readonly #abcdef: string; y: 2; }'.`,
    `  Property 'abcdef' does not exist on type '{ readonly #abcdef: number; y: 1; }'.`,
    `a.ts(10,5): error TS7053: Element implicitly has an 'any' type because expression of type '"abcdef"' can't be used to index type '{ readonly #abcdef: number; y: 1; } | { readonly #abcdef: string; y: 2; }'.`,
    `  Property 'abcdef' does not exist on type '{ readonly #abcdef: number; y: 1; } | { readonly #abcdef: string; y: 2; }'.`,
    `a.ts(11,10): error TS2551: Property 'abcdef' does not exist on type '{ readonly #abcdef: number; y: 1; } | ({ readonly #abcdef: number; y: 1; } & { w: 1; })'. Did you mean '#abcdef'?`,
    `  Property 'abcdef' does not exist on type '{ readonly #abcdef: number; y: 1; }'.`,
    `a.ts(12,10): error TS2551: Property 'abcdef' does not exist on type '{ readonly #abcdef: number; y: 1; } | ({ readonly #abcdef: number; y: 1; } & { w: 1; })'. Did you mean '\ufffd#1@#abcdef'?`,
    `a.ts(13,50): error TS2561: Object literal may only specify known properties, but 'abcdef' does not exist in type '{ readonly #abcdef: number; y: 1; }'. Did you mean to write '\ufffd#1@#abcdef'?`,
    `a.ts(20,7): error TS2551: Property 'abcdef' does not exist on type 'K | (K & { w: 1; })'. Did you mean '#abcdef'?`,
    `  Property 'abcdef' does not exist on type 'K'.`,
    `a.ts(21,7): error TS2551: Property 'abcdef' does not exist on type 'K | (K & { w: 1; })'. Did you mean '\ufffd#2@#abcdef'?`,
  ].join("\n");
  const { stdout, exitCode } = await check(dir);
  expect(stdout).toBe(expected);
  expect(exitCode).toBe(1);
});

// `IsPrivateIdentifierClassElementDeclaration` tests the kind of the value declaration: a property of a class, a method
// of a class or of an object literal, and an accessor of a class, an object literal or a type. Only such an `#x` is a
// candidate for a suggestion. A method or a property of a type, and a property of an object literal, is none.
test.concurrent("decides by the kind of its declaration whether an `#x` is suggested", async () => {
  using dir = project({
    "a.ts": `class First { #first = 1 }
class C {
  #method() {}
  get #getter() { return 1; }
  set #setter(value: number) {}
  static #stat = 1;
  accessor #auto = 1;
  m(lit: { get #sigGetter(): number; set #sigSetter(value: number); #sigMethod(): void; #sigProp: number; y: number }) {
    const o = { #litMethod() { return 1; }, get #litGetter() { return 1; }, set #litSetter(value: number) {}, #litProp: 1, y: 2 };
    const shown: never = o;
    return [
      this["method"], this["getter"], this["setter"], C["stat"], this["auto"],
      lit["sigGetter"], lit["sigSetter"], lit["sigMethod"], lit["sigProp"],
      o["litMethod"], o["litGetter"], o["litSetter"], o["litProp"],
    ];
  }
}
`,
  });
  const expected = [
    `a.ts(8,89): error TS18016: Private identifiers are not allowed outside class bodies.`,
    `a.ts(9,17): error TS18016: Private identifiers are not allowed outside class bodies.`,
    `a.ts(9,49): error TS18016: Private identifiers are not allowed outside class bodies.`,
    `a.ts(9,81): error TS18016: Private identifiers are not allowed outside class bodies.`,
    `a.ts(9,111): error TS18016: Private identifiers are not allowed outside class bodies.`,
    `a.ts(10,11): error TS2322: Type '{ #litMethod(): number; readonly #litGetter: number; #litSetter: number; #litProp: number; y: number; }' is not assignable to type 'never'.`,
    `a.ts(12,12): error TS2551: Property 'method' does not exist on type 'C'. Did you mean '\ufffd#2@#method'?`,
    `a.ts(12,28): error TS2551: Property 'getter' does not exist on type 'C'. Did you mean '\ufffd#2@#getter'?`,
    `a.ts(12,44): error TS2551: Property 'setter' does not exist on type 'C'. Did you mean '\ufffd#2@#setter'?`,
    `a.ts(12,57): error TS2551: Property 'stat' does not exist on type 'typeof C'. Did you mean '\ufffd#2@#stat'?`,
    `a.ts(12,71): error TS2551: Property 'auto' does not exist on type 'C'. Did you mean '\ufffd#2@#auto'?`,
    `a.ts(13,11): error TS2551: Property 'sigGetter' does not exist on type '{ readonly #sigGetter: number; #sigSetter: number; #sigMethod(): void; #sigProp: number; y: number; }'. Did you mean '\ufffd#2@#sigGetter'?`,
    `a.ts(13,29): error TS2551: Property 'sigSetter' does not exist on type '{ readonly #sigGetter: number; #sigSetter: number; #sigMethod(): void; #sigProp: number; y: number; }'. Did you mean '\ufffd#2@#sigSetter'?`,
    `a.ts(13,43): error TS7053: Element implicitly has an 'any' type because expression of type '"sigMethod"' can't be used to index type '{ readonly #sigGetter: number; #sigSetter: number; #sigMethod(): void; #sigProp: number; y: number; }'.`,
    `  Property 'sigMethod' does not exist on type '{ readonly #sigGetter: number; #sigSetter: number; #sigMethod(): void; #sigProp: number; y: number; }'.`,
    `a.ts(13,61): error TS7053: Element implicitly has an 'any' type because expression of type '"sigProp"' can't be used to index type '{ readonly #sigGetter: number; #sigSetter: number; #sigMethod(): void; #sigProp: number; y: number; }'.`,
    `  Property 'sigProp' does not exist on type '{ readonly #sigGetter: number; #sigSetter: number; #sigMethod(): void; #sigProp: number; y: number; }'.`,
    `a.ts(14,9): error TS2551: Property 'litMethod' does not exist on type '{ #litMethod(): number; readonly #litGetter: number; #litSetter: number; #litProp: number; y: number; }'. Did you mean '\ufffd#2@#litMethod'?`,
    `a.ts(14,25): error TS2551: Property 'litGetter' does not exist on type '{ #litMethod(): number; readonly #litGetter: number; #litSetter: number; #litProp: number; y: number; }'. Did you mean '\ufffd#2@#litGetter'?`,
    `a.ts(14,41): error TS2551: Property 'litSetter' does not exist on type '{ #litMethod(): number; readonly #litGetter: number; #litSetter: number; #litProp: number; y: number; }'. Did you mean '\ufffd#2@#litSetter'?`,
    `a.ts(14,55): error TS7053: Element implicitly has an 'any' type because expression of type '"litProp"' can't be used to index type '{ #litMethod(): number; readonly #litGetter: number; #litSetter: number; #litProp: number; y: number; }'.`,
    `  Property 'litProp' does not exist on type '{ #litMethod(): number; readonly #litGetter: number; #litSetter: number; #litProp: number; y: number; }'.`,
  ].join("\n");
  const threads = [1, 8];
  for (const { stdout, exitCode } of await Promise.all(threads.map(n => check(dir, ["--threads", String(n)])))) {
    expect(stdout).toBe(expected);
    expect(exitCode).toBe(1);
  }
});

// A class of a declaration file has `#private` for its private members, and `RawJSONInstance` of the default library
// has an `#isRawJson`. Their ids come after that of the class in `a.ts`.
test.concurrent("names an `#x` of a class in a declaration file by the name of its symbol", async () => {
  using dir = project({
    "a.ts": `import { Emitter, Other } from "lib";
declare const e: Emitter<string>;
export const a: never = { ...e };
export const b = e["privat"];
export const c: Emitter<string> = { on: null!, size: 1, privat: 2 };
export const d: Emitter<string> = new Other();
class Local { #private = 1; z = 2 }
export const f: Other = new Local();
export const g = new Local()["privat"];
declare const o: Other;
export const h = o["privat"];
export const i = Other["hidde"];
const raw = JSON.rawJSON("1");
export const j: RawJSON = { rawJSON: "1", isRawJSON: true };
export const k = raw["isRawJSON"];
export const l = raw.isRawJSON;
export const m: RawJSON = { rawJSON: "1" };
`,
    "node_modules/lib/package.json": `{"name":"lib","version":"1.0.0","types":"index.d.ts"}`,
    "node_modules/lib/index.d.ts": `export declare class Emitter<T = unknown> {
    #private;
    on(event: string, listener: (value: T) => void): this;
    readonly size: number;
}
export declare class Other { #private; static #hidden; z: number; }
`,
  });
  const expected = [
    `a.ts(3,14): error TS2322: Type '{ size: number; }' is not assignable to type 'never'.`,
    `a.ts(4,20): error TS2551: Property 'privat' does not exist on type 'Emitter<string>'. Did you mean '\ufffd#2@#private'?`,
    `a.ts(5,57): error TS2561: Object literal may only specify known properties, but 'privat' does not exist in type 'Emitter<string>'. Did you mean to write '\ufffd#2@#private'?`,
    `a.ts(6,14): error TS2322: Type 'Other' is not assignable to type 'Emitter<string>'.`,
    `  Property '#private' in type 'Other' refers to a different member that cannot be accessed from within type 'Emitter'.`,
    `a.ts(8,14): error TS2322: Type 'Local' is not assignable to type 'Other'.`,
    `  Property '#private' in type 'Local' refers to a different member that cannot be accessed from within type 'Other'.`,
    `a.ts(9,30): error TS2551: Property 'privat' does not exist on type 'Local'. Did you mean '\ufffd#1@#private'?`,
    `a.ts(11,20): error TS2551: Property 'privat' does not exist on type 'Other'. Did you mean '\ufffd#3@#private'?`,
    `a.ts(12,24): error TS2551: Property 'hidde' does not exist on type 'typeof Other'. Did you mean '\ufffd#3@#hidden'?`,
    `a.ts(14,43): error TS2561: Object literal may only specify known properties, but 'isRawJSON' does not exist in type 'RawJSONInstance'. Did you mean to write '\ufffd#4@#isRawJson'?`,
    `a.ts(15,22): error TS2551: Property 'isRawJSON' does not exist on type 'RawJSON'. Did you mean '\ufffd#4@#isRawJson'?`,
    `a.ts(16,22): error TS2551: Property 'isRawJSON' does not exist on type 'RawJSON'. Did you mean 'rawJSON'?`,
    `a.ts(17,14): error TS2322: Type '{ rawJSON: string; }' is not assignable to type 'RawJSON'.`,
    `  Property '#isRawJson' is missing in type '{ rawJSON: string; }' but required in type 'RawJSONInstance'.`,
  ].join("\n");
  const threads = [1, 8];
  for (const { stdout, exitCode } of await Promise.all(threads.map(n => check(dir, ["--threads", String(n)])))) {
    expect(stdout).toBe(expected);
    expect(exitCode).toBe(1);
  }
});

// An attribute that the props don't have gets the suggestion that a property of an object literal gets, printed as
// `symbolToString` prints it.
test.concurrent("suggests an `#x` for a JSX attribute only if a class element declares it", async () => {
  using dir = project({
    "tsconfig.json": JSON.stringify({
      compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, jsx: "preserve" },
    }),
    "jsx.d.ts": `declare namespace JSX {\n  interface Element {}\n  interface IntrinsicElements {}\n}\n`,
    "a.tsx": `class K { #abcdef = 1; y = 2 }
declare function Declared(props: K): JSX.Element;
export const declared = <Declared y={1} abcdef={2} />;
class Inside {
  #c = 1;
  m(accessor: { get #getter(): number; y: number }, method: { #method(): void; y: number }) {
    function Accessor(props: typeof accessor): JSX.Element { return null!; }
    function Method(props: typeof method): JSX.Element { return null!; }
    return [<Accessor y={1} getter={2} />, <Method y={1} method={2} />];
  }
}
`,
  });
  const { stdout, exitCode } = await check(dir);
  expect(stdout).toMatchInlineSnapshot(`
    "a.tsx(3,41): error TS2322: Type '{ y: number; abcdef: number; }' is not assignable to type 'K'.
      Property 'abcdef' does not exist on type 'K'. Did you mean '#abcdef'?
    a.tsx(9,29): error TS2322: Type '{ y: number; getter: number; }' is not assignable to type '{ readonly #getter: number; y: number; }'.
      Property 'getter' does not exist on type '{ readonly #getter: number; y: number; }'. Did you mean '#getter'?
    a.tsx(9,58): error TS2322: Type '{ y: number; method: number; }' is not assignable to type '{ #method(): void; y: number; }'.
      Property 'method' does not exist on type '{ #method(): void; y: number; }'."
  `);
  expect(exitCode).toBe(1);
});

// `checkSpreadPropOverrides` reports `left.Name`: the name of the symbol.
test.concurrent("reports TS2783 with the name of the symbol of an `#x`", async () => {
  using dir = project({
    "a.ts": `class A { #p = 1 }
class C {
  m(other: { #x(): number; y: number }) {
    return { #x() { return 1; }, y: 2, ...other };
  }
}
export { A, C };
`,
  });
  const expected = [
    `a.ts(4,14): error TS2783: '\ufffd#2@#x' is specified more than once, so this usage will be overwritten.`,
    `a.ts(4,14): error TS18016: Private identifiers are not allowed outside class bodies.`,
    `a.ts(4,34): error TS2783: 'y' is specified more than once, so this usage will be overwritten.`,
  ].join("\n");
  const threads = [1, 8];
  for (const { stdout, exitCode } of await Promise.all(threads.map(n => check(dir, ["--threads", String(n)])))) {
    expect(stdout).toBe(expected);
    expect(exitCode).toBe(1);
  }
});

// `checkPrivateIdentifierPropertyAccess` looks for a property whose value declaration has the `#x`, whatever declares
// it, and reports the class around that declaration. A copy of the property has no value declaration.
test.concurrent("reports TS18013 and TS18014 for an `#x` that a type literal declares", async () => {
  using dir = project({
    "a.ts": `class C {
  #c = 1;
  m(declared: { #x(): number; y: number }, other: { get #x(): string; z: number }) {
    const constant = { ...declared } as const;
    const both: typeof declared & typeof other = null!;
    class D {
      #x = 1;
      shadowed() { return declared.#x; }
    }
    return [declared.#x, other.#x, both.#x, constant.#x, D];
  }
}
export { C };
`,
  });
  const { stdout, exitCode } = await check(dir);
  expect(stdout).toMatchInlineSnapshot(`
    "a.ts(8,36): error TS18014: The property '#x' cannot be accessed on type '{ #x(): number; y: number; }' within this class because it is shadowed by another private identifier with the same spelling.
    a.ts(10,22): error TS18013: Property '#x' is not accessible outside class 'C' because it has a private identifier.
    a.ts(10,32): error TS18013: Property '#x' is not accessible outside class 'C' because it has a private identifier.
    a.ts(10,41): error TS2339: Property '#x' does not exist on type '{ #x(): number; y: number; } & { readonly #x: string; z: number; }'.
    a.ts(10,54): error TS2339: Property '#x' does not exist on type '{ readonly "__#private@#x": () => number; readonly y: number; }'."
  `);
  expect(exitCode).toBe(1);
});

// The value declaration of an enum member can have an `#x` too (TS18024, which the directive suppresses). A spread
// copies the member without it, and a readonly copy keeps it. It's no class element, so it's never suggested.
test.concurrent("prints an enum member named `#x` with the name of its symbol", async () => {
  using dir = project({
    "a.ts": `class U {
  #a = 1;
  m() {
    // @ts-ignore
    enum En { #member = 1, other = 2 }
    const spread: never = { ...En };
    const constant: never = { ...En } as const;
    const member: never = null! as Exclude<En, En.other>;
    return [En.#member, En.member];
  }
}
export { U };
`,
  });
  const { stdout, exitCode } = await check(dir);
  expect(stdout).toMatchInlineSnapshot(`
    "a.ts(6,11): error TS2322: Type '{ [x: number]: string; "__#private@#member": (typeof En)["\\uFFFD#1@#member"]; other: En.other; }' is not assignable to type 'never'.
    a.ts(7,11): error TS2322: Type '{ readonly [x: number]: string; readonly #member: (typeof En)["\\uFFFD#1@#member"]; readonly other: En.other; }' is not assignable to type 'never'.
    a.ts(8,11): error TS2322: Type '(typeof En)["\\uFFFD#1@#member"]' is not assignable to type 'never'.
    a.ts(9,16): error TS18013: Property '#member' is not accessible outside class 'U' because it has a private identifier.
    a.ts(9,28): error TS2339: Property 'member' does not exist on type 'typeof En'."
  `);
  expect(exitCode).toBe(1);
});
