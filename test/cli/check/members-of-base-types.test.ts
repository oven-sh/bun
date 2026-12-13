// TypeScript reads the properties and the index signatures of a base type from its reduced apparent type
// (`getPropertiesOfType`, `getPropertyOfType`, `getIndexInfoOfType`). For a type parameter that is its constraint, for
// an intersection that is `never` it is nothing, and for a class it includes the members of `Object`. An interface can
// list a type parameter as a base type, and a class gets one from a base constructor that returns it.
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
  skipLibCheck: true,
};

// Each file is a module of its own. The diagnostics are those of TypeScript 7.1.1-rc, with one checker and with several.
test.concurrent.each<[string, Record<string, string>, string[], Record<string, boolean>?]>([
  [
    "an interface that extends a type parameter and a type with another property of that name",
    {
      "type-parameter-first.ts": `interface A { a: string }
interface Clash<T extends { a: number }> extends T, A {}
export {};
`,
      "type-parameter-last.ts": `interface A { a: string }
interface Clash<T extends { a: number }> extends A, T {}
export {};
`,
      "two-declarations.ts": `interface A { a: string }
interface Clash<T extends { a: number }> extends T {}
interface Clash<T extends { a: number }> extends A {}
export {};
`,
      "three-declarations.ts": `interface A { a: string }
interface I<T extends { a: number }> extends T {}
interface I<T extends { a: number }> extends A {}
interface I<T extends { a: number }> extends T {}
export {};
`,
      "read-before-the-declaration.ts": `interface A { a: string }
declare const c: Clash<{ a: number }>;
export const n: never = c.a;
interface Clash<T extends { a: number }> extends T, A {}
`,
      "index-signature.ts": `interface A { a: string }
interface Clash<T extends { a: number }> extends T, A { [k: string]: string }
export {};
`,
      "private-properties.ts": `class P { private x = 1 }
class Q { private x = 1 }
interface Clash<T extends P> extends T, Q {}
export {};
`,
      "optional-property.ts": `interface A { a: string }
interface B { a?: string }
interface Clash<T extends B> extends T, A {}
export {};
`,
      "method-that-returns-this.ts": `interface Foo { m(): this }
interface I<T extends Foo> extends T, Foo {}
export {};
`,
      "two-type-parameters.ts": `interface I<T extends { a: number }, U extends { a: string }> extends T, U {}
export {};
`,
      "two-type-parameters-with-this.ts": `interface Foo { m(): this }
interface I<T extends Foo, U extends Foo> extends T, U {}
export {};
`,
      "in-a-function.ts": `interface A { a: string }
export function f<T extends { a: number }>() { interface I extends T, A {} let i!: I; return i; }
`,
      "alias-of-this.ts": `interface A { a: string }
export class C { a = 1; m() { type X = this; interface I extends X, A {} let i!: I; return i; } }
`,
      "class-and-interface.ts": `interface A { a: string }
declare function mk<T extends { a: number }>(): new () => T;
export function f<T extends { a: number }>() {
  class C extends mk<T>() {}
  interface C extends A {}
  return C;
}
`,
    },
    [
      "alias-of-this.ts(2,56): error TS2320: Interface 'I' cannot simultaneously extend types 'this' and 'A'.",
      "  Named property 'a' of types 'this' and 'A' are not identical.",
      "class-and-interface.ts(4,9): error TS2415: Class 'C' incorrectly extends base class 'T'.",
      "  'C' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint '{ a: number; }'.",
      "class-and-interface.ts(5,13): error TS2320: Interface 'C' cannot simultaneously extend types 'T' and 'A'.",
      "  Named property 'a' of types 'T' and 'A' are not identical.",
      "in-a-function.ts(2,58): error TS2320: Interface 'I' cannot simultaneously extend types 'T' and 'A'.",
      "  Named property 'a' of types 'T' and 'A' are not identical.",
      "index-signature.ts(2,11): error TS2320: Interface 'Clash<T>' cannot simultaneously extend types 'T' and 'A'.",
      "  Named property 'a' of types 'T' and 'A' are not identical.",
      "method-that-returns-this.ts(2,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and 'Foo'.",
      "  Named property 'm' of types 'T' and 'Foo' are not identical.",
      "optional-property.ts(3,11): error TS2320: Interface 'Clash<T>' cannot simultaneously extend types 'T' and 'A'.",
      "  Named property 'a' of types 'T' and 'A' are not identical.",
      "private-properties.ts(3,11): error TS2320: Interface 'Clash<T>' cannot simultaneously extend types 'T' and 'Q'.",
      "  Named property 'x' of types 'T' and 'Q' are not identical.",
      "read-before-the-declaration.ts(3,14): error TS2322: Type 'number' is not assignable to type 'never'.",
      "read-before-the-declaration.ts(4,11): error TS2320: Interface 'Clash<T>' cannot simultaneously extend types 'T' and 'A'.",
      "  Named property 'a' of types 'T' and 'A' are not identical.",
      "three-declarations.ts(2,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and 'A'.",
      "  Named property 'a' of types 'T' and 'A' are not identical.",
      "two-declarations.ts(2,11): error TS2320: Interface 'Clash<T>' cannot simultaneously extend types 'T' and 'A'.",
      "  Named property 'a' of types 'T' and 'A' are not identical.",
      "two-type-parameters-with-this.ts(2,11): error TS2320: Interface 'I<T, U>' cannot simultaneously extend types 'T' and 'U'.",
      "  Named property 'm' of types 'T' and 'U' are not identical.",
      "two-type-parameters.ts(1,11): error TS2320: Interface 'I<T, U>' cannot simultaneously extend types 'T' and 'U'.",
      "  Named property 'a' of types 'T' and 'U' are not identical.",
      "type-parameter-first.ts(2,11): error TS2320: Interface 'Clash<T>' cannot simultaneously extend types 'T' and 'A'.",
      "  Named property 'a' of types 'T' and 'A' are not identical.",
      "type-parameter-last.ts(2,11): error TS2320: Interface 'Clash<T>' cannot simultaneously extend types 'A' and 'T'.",
      "  Named property 'a' of types 'A' and 'T' are not identical.",
    ],
  ],
  [
    "an interface that extends a type parameter whose constraint has a string and a number index signature",
    {
      "intersection-constraint.ts": `interface S { [k: string]: string }
interface N { [n: number]: number }
interface I<T extends S & N> extends T {}
export {};
`,
      "type-literal-constraint.ts": `interface I<T extends { [k: string]: string; [n: number]: number }> extends T {}
export {};
`,
      "and-another-interface.ts": `interface S { [k: string]: string }
interface N { [n: number]: number }
interface Other { }
interface I<T extends S & N> extends T, Other {}
export {};
`,
      "through-an-alias.ts": `interface S { [k: string]: string }
interface N { [n: number]: number }
type X<T> = T;
interface I<T extends S & N> extends X<T> {}
export {};
`,
      "two-declarations.ts": `interface S { [k: string]: string }
interface N { [n: number]: number }
interface I<T extends S & N> extends T {}
interface I<T extends S & N> { }
class K<T extends S & N> {}
interface K<T extends S & N> extends T {}
export {};
`,
      "in-a-function.ts": `interface S { [k: string]: string }
interface N { [n: number]: number }
function f<T extends S & N>(t: T) {
  interface I extends T {}
  const i: I = t;
  return i;
}
export {};
`,
      "in-a-method.ts": `interface S { [k: string]: string }
interface N { [n: number]: number }
class Box<T extends S & N> {
  m(t: T) {
    interface I extends T {}
    const i: I = t;
    return i;
  }
}
export {};
`,
      "mapped-type-in-constraint.ts": `function f<T extends Record<string, string> & { [i: number]: number }>(t: T) {
  interface I extends T {}
  const i: I = t;
  return i;
}
export {};
`,
      "and-an-interface-with-a-property.ts": `interface S { [k: string]: string }
interface N { [n: number]: number }
interface Other { o: 1 }
function f<T extends S & N>(t: T) {
  interface I extends T, Other {}
  return null as unknown as I;
}
export {};
`,
      "two-type-parameters.ts": `interface S { [k: string]: string }
interface N { [n: number]: number }
interface I<T extends S, U extends N> extends T, U {}
export {};
`,
    },
    [
      "and-an-interface-with-a-property.ts(5,13): error TS2411: Property 'o' of type '1' is not assignable to 'string' index type 'string'.",
      "and-an-interface-with-a-property.ts(5,13): error TS2884: Interface 'I' cannot extend type parameter 'T'.",
      "  'I' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint 'S & N'.",
      "and-another-interface.ts(4,11): error TS2884: Interface 'I<T>' cannot extend type parameter 'T'.",
      "  'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint 'S & N'.",
      "intersection-constraint.ts(3,11): error TS2884: Interface 'I<T>' cannot extend type parameter 'T'.",
      "  'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint 'S & N'.",
      "through-an-alias.ts(4,11): error TS2884: Interface 'I<T>' cannot extend type parameter 'T'.",
      "  'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint 'S & N'.",
      "two-declarations.ts(3,11): error TS2884: Interface 'I<T>' cannot extend type parameter 'T'.",
      "  'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint 'S & N'.",
      "two-declarations.ts(6,11): error TS2884: Interface 'K<T>' cannot extend type parameter 'T'.",
      "  'K<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint 'S & N'.",
      "two-type-parameters.ts(3,11): error TS2413: 'number' index type 'number' is not assignable to 'string' index type 'string'.",
      "two-type-parameters.ts(3,11): error TS2884: Interface 'I<T, U>' cannot extend type parameter 'T'.",
      "  'I<T, U>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint 'S'.",
      "two-type-parameters.ts(3,11): error TS2884: Interface 'I<T, U>' cannot extend type parameter 'U'.",
      "  'I<T, U>' is assignable to the constraint of type 'U', but 'U' could be instantiated with a different subtype of constraint 'N'.",
      "type-literal-constraint.ts(1,11): error TS2884: Interface 'I<T>' cannot extend type parameter 'T'.",
      "  'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint '{ [k: string]: string; [n: number]: number; }'.",
      "type-literal-constraint.ts(1,46): error TS2413: 'number' index type 'number' is not assignable to 'string' index type 'string'.",
    ],
  ],
  [
    "a class that reads a property of its base type before it declares one of that name",
    {
      "member-of-object.ts": `class B0 {}
class C extends B0 {
  x = this.toString;
  toString = (() => "x") as any;
}
export {};
`,
      "value-of.ts": `class B0 {}
class C extends B0 {
  x = this.valueOf;
  valueOf = (() => "x") as any;
}
export {};
`,
      "has-own-property.ts": `class B0 {}
class C extends B0 {
  x = this.hasOwnProperty;
  hasOwnProperty = (() => "x") as any;
}
export {};
`,
      "declared-in-the-base-class.ts": `class B0 { z = 1; toString() { return "" } }
class C extends B0 {
  x = this.toString;
  y = this.z;
  w = this.q;
  toString = () => "x";
  z = 3;
  q = 1;
}
export {};
`,
      "no-base-class.ts": `class C {
  x = this.toString;
  toString = () => "x";
}
export {};
`,
      "intersection-base.ts": `declare class A { a: number }
declare class B { b: string }
declare const Mixed: new () => A & B;
class C extends Mixed {
  x = [this.a, this.b, this.c, this.toString];
  a = 1; b = ""; c = 2; toString = () => "";
}
export {};
`,
      "type-parameter-base.ts": `function f<T extends { a: number }>(B: new () => T) {
  class C extends B {
    x = [this.a, this.c, this.valueOf];
    a = 1; c = 2; valueOf = () => 1;
  }
  return C;
}
export {};
`,
      "interface-base.ts": `interface I { a: number }
declare const Base: new () => I;
class C extends Base {
  x = [this.a, this.toString];
  a = 1; toString = () => "";
}
export {};
`,
      "another-property-too.ts": `class B0 {}
class C extends B0 {
  x = this.toString;
  y = this.z;
  toString = () => "x";
  z = 3;
}
export {};
`,
      "constraint-that-is-never.ts": `function f<T extends { k: 1; a: number } & { k: 2 }>(B: new () => T) {
  class C extends B {
    x = this.a;
    a = 2;
  }
  return C;
}
export {};
`,
    },
    [
      "another-property-too.ts(4,12): error TS2729: Property 'z' is used before its initialization.",
      "constraint-that-is-never.ts(2,9): error TS2415: Class 'C' incorrectly extends base class 'T'.",
      "  'T' could be instantiated with an arbitrary type which could be unrelated to 'C'.",
      "constraint-that-is-never.ts(3,14): error TS2729: Property 'a' is used before its initialization.",
      "declared-in-the-base-class.ts(5,12): error TS2729: Property 'q' is used before its initialization.",
      "intersection-base.ts(5,29): error TS2729: Property 'c' is used before its initialization.",
      "no-base-class.ts(2,12): error TS2729: Property 'toString' is used before its initialization.",
      "type-parameter-base.ts(2,9): error TS2415: Class 'C' incorrectly extends base class 'T'.",
      "  'C' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint '{ a: number; }'.",
      "type-parameter-base.ts(3,23): error TS2729: Property 'c' is used before its initialization.",
    ],
    { useDefineForClassFields: false },
  ],
  [
    "an accessor or an `override` for a property of a base type that is a type parameter or an intersection",
    {
      "accessor-for-a-property.ts": `function f<T extends { k: 1; a: number } & { k: 2 }>(B: new () => T) {
  class C extends B {
    get a() { return 1; }
  }
  return C;
}
export {};
`,
      "override-of-a-similar-name.ts": `function f<T extends { k: 1; foo(): void } & { k: 2 }>(B: new () => T) {
  class C extends B {
    override fooo() {}
  }
  return C;
}
export {};
`,
      "accessor-for-a-property-of-an-intersection.ts": `declare class A { a: number; get g(): number; m(): void }
declare class B { b: string }
declare const Mixed: new () => A & B;
class C extends Mixed { get a() { return 1 } g = 2; b = "x" }
export {};
`,
      "override-of-a-similar-name-in-an-intersection.ts": `declare class A { foo(): void; bar: number }
declare class B { baz: string }
declare const Mixed: new () => A & B;
class C extends Mixed { override fooo() {} override bazz = "" ; override toStrin() {} }
export {};
`,
    },
    [
      "accessor-for-a-property-of-an-intersection.ts(4,29): error TS2611: 'a' is defined as a property in class 'A & B', but is overridden here in 'C' as an accessor.",
      "accessor-for-a-property-of-an-intersection.ts(4,46): error TS2610: 'g' is defined as an accessor in class 'A & B', but is overridden here in 'C' as an instance property.",
      "accessor-for-a-property.ts(2,9): error TS2415: Class 'C' incorrectly extends base class 'T'.",
      "  'T' could be instantiated with an arbitrary type which could be unrelated to 'C'.",
      "override-of-a-similar-name-in-an-intersection.ts(4,34): error TS4117: This member cannot have an 'override' modifier because it is not declared in the base class 'A & B'. Did you mean 'foo'?",
      "override-of-a-similar-name-in-an-intersection.ts(4,53): error TS4117: This member cannot have an 'override' modifier because it is not declared in the base class 'A & B'. Did you mean 'baz'?",
      "override-of-a-similar-name-in-an-intersection.ts(4,74): error TS4113: This member cannot have an 'override' modifier because it is not declared in the base class 'A & B'.",
      "override-of-a-similar-name.ts(2,9): error TS2415: Class 'C' incorrectly extends base class 'T'.",
      "  'T' could be instantiated with an arbitrary type which could be unrelated to 'C'.",
      "override-of-a-similar-name.ts(3,14): error TS4113: This member cannot have an 'override' modifier because it is not declared in the base class 'T'.",
    ],
  ],
  [
    "the static members that a class inherits from a base constructor of a type parameter type",
    {
      "type-parameter-with-a-union-constraint.ts": `declare class A { static s: number; a: 1 }
declare class B { static s: number; static t: string; a: 1 }
function f<T extends typeof A | typeof B>(Base: T) {
  class C extends Base {}
  const n: never = C.s;
  const m: never = C.t;
  return C;
}
export {};
`,
      "union-of-intersections-as-constraint.ts": `type Ctor = new () => { a: 1 };
function f<T extends (Ctor & { s: number }) | (Ctor & { s: string; t: 1 })>(Base: T) {
  class C extends Base {}
  const n: never = C.s;
  const m: never = C.t;
  return C;
}
export {};
`,
      "union.ts": `declare class A { static s: number; a: 1 }
declare class B { static s: number; static t: string; a: 1 }
declare const Base: typeof A | typeof B;
class C extends Base {}
export const n: never = C.s;
export const m: never = C.t;
`,
      "union-of-intersections.ts": `type Ctor = new () => { a: 1 };
declare const Base: (Ctor & { s: number }) | (Ctor & { s: string; t: 1 });
class C extends Base {}
export const n: never = C.s;
export const m: never = C.t;
`,
      "constraint-that-is-never.ts": `function f<T extends (new () => { a: 1 }) & { k: 1; s: number } & { k: 2 }>(Base: T) {
  class C extends Base {}
  const n: never = C.s;
  return C;
}
export {};
`,
      "type-parameter-with-an-interface.ts": `interface Statics { s: number }
function f<T extends (new () => { a: 1 }) & Statics>(Base: T) {
  class C extends Base { static own = C.s; }
  const n: never = C.s;
  const o: never = C.toString;
  return C;
}
export {};
`,
    },
    [
      "constraint-that-is-never.ts(2,19): error TS2507: Type 'T' is not a constructor function type.",
      "constraint-that-is-never.ts(3,9): error TS2322: Type 'any' is not assignable to type 'never'.",
      "constraint-that-is-never.ts(3,22): error TS2339: Property 's' does not exist on type 'typeof C'.",
      "type-parameter-with-a-union-constraint.ts(5,9): error TS2322: Type 'number' is not assignable to type 'never'.",
      "type-parameter-with-a-union-constraint.ts(6,9): error TS2322: Type 'any' is not assignable to type 'never'.",
      "type-parameter-with-a-union-constraint.ts(6,22): error TS2339: Property 't' does not exist on type '{ new (): C; s: number; prototype: f.C; } & T'.",
      "type-parameter-with-an-interface.ts(3,9): error TS2545: A mixin class must have a constructor with a single rest parameter of type 'any[]'.",
      "type-parameter-with-an-interface.ts(4,9): error TS2322: Type 'number' is not assignable to type 'never'.",
      "type-parameter-with-an-interface.ts(5,9): error TS2322: Type '(() => string) & (() => string)' is not assignable to type 'never'.",
      "union-of-intersections-as-constraint.ts(4,9): error TS2322: Type 'string | number' is not assignable to type 'never'.",
      "  Type 'string' is not assignable to type 'never'.",
      "union-of-intersections-as-constraint.ts(5,9): error TS2322: Type 'any' is not assignable to type 'never'.",
      "union-of-intersections-as-constraint.ts(5,22): error TS2339: Property 't' does not exist on type '{ new (): C; s: string | number; prototype: f.C; } & T'.",
      "union-of-intersections.ts(4,14): error TS2322: Type 'any' is not assignable to type 'never'.",
      "union-of-intersections.ts(4,27): error TS2339: Property 's' does not exist on type 'typeof C'.",
      "union-of-intersections.ts(5,14): error TS2322: Type 'any' is not assignable to type 'never'.",
      "union-of-intersections.ts(5,27): error TS2339: Property 't' does not exist on type 'typeof C'.",
      "union.ts(5,14): error TS2322: Type 'any' is not assignable to type 'never'.",
      "union.ts(5,27): error TS2339: Property 's' does not exist on type 'typeof C'.",
      "union.ts(6,14): error TS2322: Type 'any' is not assignable to type 'never'.",
      "union.ts(6,27): error TS2339: Property 't' does not exist on type 'typeof C'.",
    ],
  ],
])("%s", async (_, files, diagnostics, options = {}) => {
  using dir = tempDir("check-members-of-base-types", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options } }),
  });
  // The check of another file can be the first to resolve the members of a type that the files share.
  for (const threads of ["--threads=1", "--threads=8"]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", threads];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const told = stdout.split("\n").filter(line => line !== "");
    expect({ threads, diagnostics: told, exitCode }).toEqual({ threads, diagnostics, exitCode: 1 });
  }
});
