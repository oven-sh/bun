// A tuple type is a reference to a tuple target. `getTypeWithThisArgument` gives it a `this` argument, as it does for a
// reference to a class or an interface: the interface or the class that has the tuple as a base type, the type variable
// that has it as its constraint, or the intersection that it's a member of. `this` in the members that the tuple has
// from `Array` is that argument.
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
test.concurrent.each<[string, Record<string, string>, string[]]>([
  [
    "an interface that extends a tuple and an array",
    {
      "only-length-differs.ts": `type Tup = [number, string];
interface I extends Tup, Array<number | string> {}
export {};
`,
      "two-declarations.ts": `type Tup = [number, string];
interface I extends Tup {}
interface I extends Array<number | string> {}
export {};
`,
      "read-before-the-declaration.ts": `declare const i: I;
export const s: never = i.sort();
type Tup = [number, string];
interface I extends Tup, Array<number | string> {}
`,
      "declares-length.ts": `type Tup = [number, string];
interface I extends Tup, Array<number | string> { length: 2 }
export {};
`,
      "class-and-interface.ts": `type Tup = [number, string];
class C { declare x: number }
interface C extends Tup, Array<number | string> { length: 2 }
export {};
`,
      "this-of-sort.ts": `type Tup = [number, string];
interface I extends Tup, Array<number | string> { length: 2 }
declare const i: I;
export const n: never = i.sort();
`,
      "generic-alias.ts": `type Pair<A, B> = [A, B];
interface I<X> extends Pair<X, string>, Array<X | string> {}
export {};
`,
      "type-parameter-and-array.ts": `interface I<T extends [number, string]> extends T, Array<number | string> {}
export {};
`,
      "type-parameter-and-its-constraint.ts": `type Tup = [number, string];
interface I<T extends Tup> extends Tup, T {}
export {};
`,
      "two-type-parameters.ts": `interface I<T extends [number, string], U extends [number, string]> extends T, U {}
export {};
`,
    },
    [
      "generic-alias.ts(2,11): error TS2320: Interface 'I<X>' cannot simultaneously extend types 'Pair<X, string>' and '(string | X)[]'.",
      "  Named property 'length' of types 'Pair<X, string>' and '(string | X)[]' are not identical.",
      "only-length-differs.ts(2,11): error TS2320: Interface 'I' cannot simultaneously extend types 'Tup' and '(string | number)[]'.",
      "  Named property 'length' of types 'Tup' and '(string | number)[]' are not identical.",
      "read-before-the-declaration.ts(2,14): error TS2322: Type 'I' is not assignable to type 'never'.",
      "read-before-the-declaration.ts(4,11): error TS2320: Interface 'I' cannot simultaneously extend types 'Tup' and '(string | number)[]'.",
      "  Named property 'length' of types 'Tup' and '(string | number)[]' are not identical.",
      "this-of-sort.ts(4,14): error TS2322: Type 'I' is not assignable to type 'never'.",
      "two-declarations.ts(2,11): error TS2320: Interface 'I' cannot simultaneously extend types 'Tup' and '(string | number)[]'.",
      "  Named property 'length' of types 'Tup' and '(string | number)[]' are not identical.",
      "two-type-parameters.ts(1,11): error TS2320: Interface 'I<T, U>' cannot simultaneously extend types 'T' and 'U'.",
      "  Named property 'copyWithin' of types 'T' and 'U' are not identical.",
      "two-type-parameters.ts(1,11): error TS2320: Interface 'I<T, U>' cannot simultaneously extend types 'T' and 'U'.",
      "  Named property 'fill' of types 'T' and 'U' are not identical.",
      "two-type-parameters.ts(1,11): error TS2320: Interface 'I<T, U>' cannot simultaneously extend types 'T' and 'U'.",
      "  Named property 'sort' of types 'T' and 'U' are not identical.",
      "type-parameter-and-array.ts(1,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and '(string | number)[]'.",
      "  Named property 'copyWithin' of types 'T' and '(string | number)[]' are not identical.",
      "type-parameter-and-array.ts(1,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and '(string | number)[]'.",
      "  Named property 'fill' of types 'T' and '(string | number)[]' are not identical.",
      "type-parameter-and-array.ts(1,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and '(string | number)[]'.",
      "  Named property 'length' of types 'T' and '(string | number)[]' are not identical.",
      "type-parameter-and-array.ts(1,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and '(string | number)[]'.",
      "  Named property 'sort' of types 'T' and '(string | number)[]' are not identical.",
      "type-parameter-and-its-constraint.ts(2,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'Tup' and 'T'.",
      "  Named property 'copyWithin' of types 'Tup' and 'T' are not identical.",
      "type-parameter-and-its-constraint.ts(2,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'Tup' and 'T'.",
      "  Named property 'fill' of types 'Tup' and 'T' are not identical.",
      "type-parameter-and-its-constraint.ts(2,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'Tup' and 'T'.",
      "  Named property 'sort' of types 'Tup' and 'T' are not identical.",
    ],
  ],
  [
    "an interface that extends a tuple and an interface with a method of a tuple",
    {
      "returns-this.ts": `type Tup = [number, string];
interface J { fill(value: number | string, start?: number, end?: number): this }
interface I extends Tup, J {}
export {};
`,
      "returns-this-and-own-element.ts": `type Tup = [number, string];
interface J { fill(value: number | string, start?: number, end?: number): this }
interface I extends Tup, J { 0: string }
export {};
`,
      "returns-this-with-rest-element.ts": `type Tup = [a: number, b?: string, ...rest: boolean[]];
interface J { fill(value: number | string | boolean | undefined, start?: number, end?: number): this }
interface I extends Tup, J {}
export {};
`,
      "returns-the-tuple.ts": `type Tup = [number, string];
interface J { fill(value: number | string, start?: number, end?: number): Tup }
interface I extends Tup, J {}
export {};
`,
      "type-parameter-and-returns-this.ts": `interface J { fill(value: number | string, start?: number, end?: number): this }
interface I<T extends [number, string]> extends T, J {}
export {};
`,
      "array-type-parameter-and-returns-this.ts": `interface J { fill(value: number, start?: number, end?: number): this }
interface I<T extends number[]> extends T, J {}
export {};
`,
      "own-sort.ts": `type Tup = [number, string];
interface I extends Tup { sort(): Tup }
export {};
`,
      "own-fill.ts": `type Tup = [number, string];
interface I extends Tup { fill(value: number | string, start?: number, end?: number): I }
export {};
`,
      "own-sort-beside-returns-this.ts": `type Tup = [number, string];
interface J { fill(value: number | string, start?: number, end?: number): this }
interface I extends Tup, J { sort(): Tup }
export {};
`,
      "own-sort-and-fill.ts": `type Tup = [number, string];
interface J { fill(value: number | string, start?: number, end?: number): this }
interface I extends Tup, J { fill(value: number | string, start?: number, end?: number): this; sort(): Tup }
export {};
`,
      "own-sort-beside-other-property.ts": `type Tup = [number, string];
interface J { extra: 1 }
interface I extends Tup, J { sort(): Tup }
export {};
`,
      "own-sort-and-length-beside-array.ts": `type Tup = [number, string];
interface I extends Tup, Array<number | string> { length: 2; sort(): Tup }
export {};
`,
      "class-and-interface-with-own-reverse.ts": `type Tup = [number, string];
class C { declare x: number }
interface C extends Tup, Array<number | string> { length: 2; reverse(): Tup }
export {};
`,
    },
    [
      "array-type-parameter-and-returns-this.ts(2,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and 'J'.",
      "  Named property 'fill' of types 'T' and 'J' are not identical.",
      "own-fill.ts(2,11): error TS2430: Interface 'I' incorrectly extends interface '[number, string]'.",
      "  The types returned by 'fill(...)' are incompatible between these types.",
      "    Type 'I' is not assignable to type 'this'.",
      "      'I' is assignable to the constraint of type 'this', but 'this' could be instantiated with a different subtype of constraint 'I'.",
      "own-sort-and-fill.ts(3,11): error TS2430: Interface 'I' incorrectly extends interface '[number, string]'.",
      "  The types returned by 'sort(...)' are incompatible between these types.",
      "    Type 'Tup' is not assignable to type 'this'.",
      "      'Tup' is assignable to the constraint of type 'this', but 'this' could be instantiated with a different subtype of constraint 'I'.",
      "own-sort-and-length-beside-array.ts(2,11): error TS2430: Interface 'I' incorrectly extends interface '(string | number)[]'.",
      "  The types returned by 'sort(...)' are incompatible between these types.",
      "    Type 'Tup' is not assignable to type 'this'.",
      "      'Tup' is assignable to the constraint of type 'this', but 'this' could be instantiated with a different subtype of constraint 'I'.",
      "own-sort-and-length-beside-array.ts(2,11): error TS2430: Interface 'I' incorrectly extends interface '[number, string]'.",
      "  The types returned by 'sort(...)' are incompatible between these types.",
      "    Type 'Tup' is not assignable to type 'this'.",
      "      'Tup' is assignable to the constraint of type 'this', but 'this' could be instantiated with a different subtype of constraint 'I'.",
      "own-sort-beside-other-property.ts(3,11): error TS2430: Interface 'I' incorrectly extends interface '[number, string]'.",
      "  The types returned by 'sort(...)' are incompatible between these types.",
      "    Type 'Tup' is not assignable to type 'this'.",
      "      'this' could be instantiated with an arbitrary type which could be unrelated to 'Tup'.",
      "own-sort-beside-returns-this.ts(3,11): error TS2430: Interface 'I' incorrectly extends interface '[number, string]'.",
      "  The types returned by 'sort(...)' are incompatible between these types.",
      "    Type 'Tup' is not assignable to type 'this'.",
      "      'Tup' is assignable to the constraint of type 'this', but 'this' could be instantiated with a different subtype of constraint 'I'.",
      "own-sort.ts(2,11): error TS2430: Interface 'I' incorrectly extends interface '[number, string]'.",
      "  The types returned by 'sort(...)' are incompatible between these types.",
      "    Type 'Tup' is not assignable to type 'this'.",
      "      'Tup' is assignable to the constraint of type 'this', but 'this' could be instantiated with a different subtype of constraint 'I'.",
      "returns-the-tuple.ts(3,11): error TS2320: Interface 'I' cannot simultaneously extend types 'Tup' and 'J'.",
      "  Named property 'fill' of types 'Tup' and 'J' are not identical.",
      "returns-this-and-own-element.ts(3,11): error TS2430: Interface 'I' incorrectly extends interface '[number, string]'.",
      "  Types of property '0' are incompatible.",
      "    Type 'string' is not assignable to type 'number'.",
      "returns-this-with-rest-element.ts(3,11): error TS2430: Interface 'I' incorrectly extends interface '[a: number, b?: string | undefined, ...rest: boolean[]]'.",
      "type-parameter-and-returns-this.ts(2,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and 'J'.",
      "  Named property 'fill' of types 'T' and 'J' are not identical.",
    ],
  ],
  [
    "an interface that extends an intersection with a tuple",
    {
      "and-an-array.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface I extends X, Array<number | string> {}
export {};
`,
      "and-an-array-declares-length.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface I extends X, Array<number | string> { length: 2 }
export {};
`,
      "and-returns-this.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface J { fill(value: number | string, start?: number, end?: number): this }
interface I extends X, J {}
export {};
`,
      "returns-this-first.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface J { fill(value: number | string, start?: number, end?: number): this }
interface I extends J, X {}
export {};
`,
      "and-returns-the-intersection.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface J { fill(value: number | string, start?: number, end?: number): X }
interface I extends X, J {}
export {};
`,
      "and-an-interface-of-the-tuple.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface K extends Tup {}
interface I extends X, K {}
export {};
`,
      "through-an-interface.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface J { fill(value: number | string, start?: number, end?: number): this }
interface I0 extends X {}
interface I extends I0, J {}
export {};
`,
      "through-an-interface-and-an-array.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface K extends X {}
interface I extends K, Array<number | string> {}
export {};
`,
      "through-an-interface-declares-length.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface K extends X {}
interface I extends K, Array<number | string> { length: 2 }
export {};
`,
      "own-sort.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface J { other: 1 }
interface I extends X, J { sort(): X }
export {};
`,
      "this-of-sort.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface I extends X {}
declare const i: I;
export const n: never = i.sort();
`,
      "this-of-fill.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface J { fill(value: number | string, start?: number, end?: number): this }
interface I extends J, X {}
declare const i: I;
export const n: never = i.fill(0);
export const m: never = i.sort();
`,
      "own-sort-of-the-intersection.ts": `type Tup = [number, string];
type X = Tup & { sort(): unknown };
interface I extends X {}
interface K extends X {}
declare const i: I;
declare const k: K;
export const a: never = i.sort();
export const b: never = k.sort();
`,
      "alias-read-first.ts": `type Tup = [number, string];
type X = Tup & { sort(): unknown };
declare const x: X;
export const a: never = x.sort();
interface I extends X {}
declare const i: I;
export const b: never = i.sort();
`,
      "interface-read-first.ts": `type Tup = [number, string];
type X = Tup & { sort(): unknown };
interface I extends X {}
declare const i: I;
export const b: never = i.sort();
declare const x: X;
export const a: never = x.sort();
`,
    },
    [
      "alias-read-first.ts(4,14): error TS2322: Type 'X' is not assignable to type 'never'.",
      "alias-read-first.ts(7,14): error TS2322: Type 'I' is not assignable to type 'never'.",
      "and-an-array.ts(3,11): error TS2320: Interface 'I' cannot simultaneously extend types 'X' and '(string | number)[]'.",
      "  Named property 'length' of types 'X' and '(string | number)[]' are not identical.",
      "and-returns-the-intersection.ts(4,11): error TS2320: Interface 'I' cannot simultaneously extend types 'X' and 'J'.",
      "  Named property 'fill' of types 'X' and 'J' are not identical.",
      "interface-read-first.ts(5,14): error TS2322: Type 'I' is not assignable to type 'never'.",
      "interface-read-first.ts(7,14): error TS2322: Type 'X' is not assignable to type 'never'.",
      "own-sort-of-the-intersection.ts(7,14): error TS2322: Type 'I' is not assignable to type 'never'.",
      "own-sort-of-the-intersection.ts(8,14): error TS2322: Type 'K' is not assignable to type 'never'.",
      "own-sort.ts(4,11): error TS2430: Interface 'I' incorrectly extends interface '[number, string] & { extra: 1; }'.",
      "  Type 'I' is not assignable to type '[number, string]'.",
      "    The types returned by 'sort(...)' are incompatible between these types.",
      "      Type 'X' is not assignable to type 'this'.",
      "        'this' could be instantiated with an arbitrary type which could be unrelated to 'X'.",
      "this-of-fill.ts(6,14): error TS2322: Type 'I' is not assignable to type 'never'.",
      "this-of-fill.ts(7,14): error TS2322: Type 'I' is not assignable to type 'never'.",
      "this-of-sort.ts(5,14): error TS2322: Type 'I' is not assignable to type 'never'.",
      "through-an-interface-and-an-array.ts(4,11): error TS2320: Interface 'I' cannot simultaneously extend types 'K' and '(string | number)[]'.",
      "  Named property 'length' of types 'K' and '(string | number)[]' are not identical.",
    ],
  ],
  [
    "an interface that extends a type parameter constrained to a tuple",
    {
      "this-of-sort.ts": `interface I<T extends [number, string]> extends T {}
declare const i: I<[number, string]>;
function f<T extends [number, string]>(i: I<T>) { const n: never = i.sort(); }
export {};
`,
      "intersection-constraint.ts": `interface I<T extends [number, string] & { x: 1 }> extends T {}
export function f<T extends [number, string] & { x: 1 }>(i: I<T>) { const n: never = i.sort(); }
`,
      "intersection-constraint-with-sort.ts": `interface I<T extends [number, string] & { sort(): unknown }> extends T {}
export function f<T extends [number, string] & { sort(): unknown }>(t: T, i: I<T>) {
  const a: never = t.sort();
  const b: never = i.sort();
}
`,
      "alias-in-constraint.ts": `type Tup = [number, string];
interface I<T extends Tup & { x: 1 }> extends T {}
export function f<T extends Tup & { x: 1 }>(i: I<T>) { const n: never = i.sort(); }
`,
      "mapped-type-argument.ts": `interface I<T extends unknown[]> extends T {}
export function f<U extends [number, string], V extends { [K in keyof U]: U[K] }>(i: I<V>) { const n: never = i.sort(); }
`,
      "mapped-array-type-argument.ts": `interface I<T extends unknown[]> extends T {}
export function f<U extends unknown[], V extends { [K in keyof U]: U[K] }>(i: I<V>) { const n: never = i.sort(); }
`,
      "mapped-constraint.ts": `interface I<T extends [number, string] & { [K in keyof T]: unknown }> extends T {}
export function f<T extends [number, string] & { [K in keyof T]: unknown }>(t: T, i: I<T>) {
  const a: never = t.sort();
  const b: never = i.sort();
}
`,
      "and-a-generic-interface.ts": `interface J<T> { fill(value: number | string, start?: number, end?: number): T }
interface I<T extends [number, string]> extends T, J<T> {}
export {};
`,
      "intersection-and-a-generic-interface.ts": `interface J<T> { fill(value: number | string, start?: number, end?: number): T }
interface I<T extends [number, string] & { x: 1 }> extends T, J<T> {}
export {};
`,
      "intersection-and-returns-this.ts": `interface J<T> { fill(value: number | string, start?: number, end?: number): T }
interface K { fill(value: number | string, start?: number, end?: number): this }
interface I<T extends [number, string] & { x: 1 }> extends T, K {}
export {};
`,
      "assigned-to-a-generic-interface.ts": `interface J<T> { fill(value: number | string, start?: number, end?: number): T }
interface I<T extends [number, string]> extends T {}
declare function f<T extends [number, string]>(i: I<T>): J<T>;
export function g<T extends [number, string]>(i: I<T>): J<T> { return i; }
`,
      "two-intersection-constraints.ts": `type C = [number, string] & { x: 1 };
interface I<T extends C, U extends C> extends T, U {}
export {};
`,
      "two-intersection-constraints-with-sort.ts": `type C = [number, string] & { sort(): unknown };
interface I<T extends C, U extends C> extends T, U {}
export {};
`,
      "intersection-and-array.ts": `interface I<T extends [number, string] & { x: 1 }> extends T, Array<number | string> {}
export {};
`,
      "intersection-and-array-declares-length.ts": `interface I<T extends [number, string] & { x: 1 }> extends T, Array<number | string> { length: 2 }
export {};
`,
      "intersection-and-returns-the-intersection.ts": `type X = [number, string] & { x: 1 };
interface J { fill(value: number | string, start?: number, end?: number): X }
interface I<T extends X> extends T, J {}
export {};
`,
    },
    [
      "alias-in-constraint.ts(2,11): error TS2884: Interface 'I<T>' cannot extend type parameter 'T'.",
      "  'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint 'Tup & { x: 1; }'.",
      "alias-in-constraint.ts(3,62): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[number, string] & { x: 1; }' is not assignable to type 'never'.",
      "and-a-generic-interface.ts(2,11): error TS2884: Interface 'I<T>' cannot extend type parameter 'T'.",
      "  'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint '[number, string]'.",
      "assigned-to-a-generic-interface.ts(2,11): error TS2884: Interface 'I<T>' cannot extend type parameter 'T'.",
      "  'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint '[number, string]'.",
      "intersection-and-a-generic-interface.ts(2,11): error TS2884: Interface 'I<T>' cannot extend type parameter 'T'.",
      "  'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint '[number, string] & { x: 1; }'.",
      "intersection-and-array-declares-length.ts(1,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and '(string | number)[]'.",
      "  Named property 'copyWithin' of types 'T' and '(string | number)[]' are not identical.",
      "intersection-and-array-declares-length.ts(1,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and '(string | number)[]'.",
      "  Named property 'fill' of types 'T' and '(string | number)[]' are not identical.",
      "intersection-and-array-declares-length.ts(1,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and '(string | number)[]'.",
      "  Named property 'sort' of types 'T' and '(string | number)[]' are not identical.",
      "intersection-and-array.ts(1,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and '(string | number)[]'.",
      "  Named property 'copyWithin' of types 'T' and '(string | number)[]' are not identical.",
      "intersection-and-array.ts(1,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and '(string | number)[]'.",
      "  Named property 'fill' of types 'T' and '(string | number)[]' are not identical.",
      "intersection-and-array.ts(1,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and '(string | number)[]'.",
      "  Named property 'length' of types 'T' and '(string | number)[]' are not identical.",
      "intersection-and-array.ts(1,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and '(string | number)[]'.",
      "  Named property 'sort' of types 'T' and '(string | number)[]' are not identical.",
      "intersection-and-returns-the-intersection.ts(3,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and 'J'.",
      "  Named property 'fill' of types 'T' and 'J' are not identical.",
      "intersection-and-returns-this.ts(3,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'T' and 'K'.",
      "  Named property 'fill' of types 'T' and 'K' are not identical.",
      "intersection-constraint-with-sort.ts(1,11): error TS2884: Interface 'I<T>' cannot extend type parameter 'T'.",
      "  'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint '[number, string] & { sort(): unknown; }'.",
      "intersection-constraint-with-sort.ts(3,9): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[number, string] & { sort(): unknown; }' is not assignable to type 'never'.",
      "intersection-constraint-with-sort.ts(4,9): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[number, string] & { sort(): unknown; }' is not assignable to type 'never'.",
      "intersection-constraint.ts(1,11): error TS2884: Interface 'I<T>' cannot extend type parameter 'T'.",
      "  'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint '[number, string] & { x: 1; }'.",
      "intersection-constraint.ts(2,75): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[number, string] & { x: 1; }' is not assignable to type 'never'.",
      "mapped-array-type-argument.ts(1,11): error TS2884: Interface 'I<T>' cannot extend type parameter 'T'.",
      "  'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint 'unknown[]'.",
      "mapped-array-type-argument.ts(2,93): error TS2322: Type 'unknown[]' is not assignable to type 'never'.",
      "mapped-constraint.ts(1,79): error TS2312: An interface can only extend an object type or intersection of object types with statically known members.",
      "mapped-constraint.ts(3,9): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[number, string] & { [K in keyof T]: unknown; }' is not assignable to type 'never'.",
      "mapped-constraint.ts(4,9): error TS2322: Type 'any' is not assignable to type 'never'.",
      "mapped-constraint.ts(4,22): error TS2339: Property 'sort' does not exist on type 'I<T>'.",
      "mapped-type-argument.ts(1,11): error TS2884: Interface 'I<T>' cannot extend type parameter 'T'.",
      "  'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint 'unknown[]'.",
      "mapped-type-argument.ts(2,100): error TS2322: Type '[number, string]' is not assignable to type 'never'.",
      "this-of-sort.ts(1,11): error TS2884: Interface 'I<T>' cannot extend type parameter 'T'.",
      "  'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint '[number, string]'.",
      "this-of-sort.ts(3,57): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[number, string]' is not assignable to type 'never'.",
      "two-intersection-constraints-with-sort.ts(2,11): error TS2320: Interface 'I<T, U>' cannot simultaneously extend types 'T' and 'U'.",
      "  Named property 'copyWithin' of types 'T' and 'U' are not identical.",
      "two-intersection-constraints-with-sort.ts(2,11): error TS2320: Interface 'I<T, U>' cannot simultaneously extend types 'T' and 'U'.",
      "  Named property 'fill' of types 'T' and 'U' are not identical.",
      "two-intersection-constraints-with-sort.ts(2,11): error TS2320: Interface 'I<T, U>' cannot simultaneously extend types 'T' and 'U'.",
      "  Named property 'sort' of types 'T' and 'U' are not identical.",
      "two-intersection-constraints.ts(2,11): error TS2320: Interface 'I<T, U>' cannot simultaneously extend types 'T' and 'U'.",
      "  Named property 'copyWithin' of types 'T' and 'U' are not identical.",
      "two-intersection-constraints.ts(2,11): error TS2320: Interface 'I<T, U>' cannot simultaneously extend types 'T' and 'U'.",
      "  Named property 'fill' of types 'T' and 'U' are not identical.",
      "two-intersection-constraints.ts(2,11): error TS2320: Interface 'I<T, U>' cannot simultaneously extend types 'T' and 'U'.",
      "  Named property 'sort' of types 'T' and 'U' are not identical.",
    ],
  ],
  [
    "a class whose base type is a tuple",
    {
      "own-sort.ts": `type Tup = [number, string];
declare const base: new () => Tup;
class C extends base { sort(): Tup { return null!; } }
export {};
`,
      "super.ts": `type Tup = [number, string];
declare const base: new () => Tup;
class C extends base { m() { const n: never = super.sort(); } }
export {};
`,
      "type-parameter.ts": `export function mix<T extends [number, string]>(Base: new () => T) {
  class M extends Base {}
  const m = new M();
  const n: never = m.sort();
  return M;
}
`,
      "type-parameter-in-class-expression.ts": `export function mix<T extends [number, string]>(Base: new () => T) {
  return class extends Base { foo() { const n: never = this.sort(); } };
}
`,
      "type-parameter-of-constructor.ts": `export function mix<T extends [number, string], X extends new (...a: any[]) => T>(Base: X) {
  class M extends Base { m() { const n: never = this.sort(); } }
  return M;
}
`,
      "implements-tuple.ts": `type Tup = [number, string];
declare class C extends Array<number | string> implements Tup { 0: number; 1: string; length: 2; sort(): Tup }
export {};
`,
      "implements-tuple-sort-returns-number.ts": `type Tup = [number, string];
declare class C extends Array<number | string> implements Tup { 0: number; 1: string; length: 2; sort(): number }
export {};
`,
      "implements-returns-this.ts": `type Tup = [number, string];
interface J { fill(value: number | string, start?: number, end?: number): this }
declare const base: new () => Tup;
class C extends base implements J {}
export {};
`,
      "implements-sort-returns-this.ts": `type Tup = [number, string];
interface J { sort(compareFn?: (a: number | string, b: number | string) => number): this }
declare const base: new () => Tup;
class C extends base implements J {}
export {};
`,
      "intersection-implements-returns-this.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface J { fill(value: number | string, start?: number, end?: number): this }
declare const base: new () => X;
class C extends base implements J {}
export {};
`,
      "interface-of-tuple-implements-returns-this.ts": `type Tup = [number, string];
interface J { fill(value: number | string, start?: number, end?: number): this }
interface I0 extends Tup {}
interface I extends I0, J {}
declare const base: new () => I0;
class C extends base implements J {}
export {};
`,
      "interface-extends-class-and-returns-this.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface J { fill(value: number | string, start?: number, end?: number): this }
declare const base: new () => X;
class C extends base { x = 1 }
interface D extends C, J {}
export {};
`,
      "this-of-fill.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
declare const base: new () => X;
class C extends base { x = 1; m() { const n: never = this.fill(0); } }
declare const c: C;
export const k: never = c.fill(0);
interface I extends X { y: 1 }
declare const i: I;
export const k2: never = i.fill(0);
`,
      "intersection-with-sort.ts": `type Tup = [number, string];
type X = Tup & { x: 1; sort(): unknown };
declare const base: new () => X;
class C extends base {}
class D extends base {}
declare const c: C;
declare const d: D;
declare const v: [number, string] & { x: 1; sort(): unknown };
export const k: never = c.sort();
export const l: never = d.sort();
export const m: never = v.sort();
`,
    },
    [
      "implements-tuple-sort-returns-number.ts(2,98): error TS2416: Property 'sort' in type 'C' is not assignable to the same property in base type '(string | number)[]'.",
      "  Type '() => number' is not assignable to type '(compareFn?: ((a: string | number, b: string | number) => number) | undefined) => this'.",
      "    Type 'number' is not assignable to type 'this'.",
      "      'this' could be instantiated with an arbitrary type which could be unrelated to 'number'.",
      "implements-tuple-sort-returns-number.ts(2,98): error TS2416: Property 'sort' in type 'C' is not assignable to the same property in base type '[number, string]'.",
      "  Type '() => number' is not assignable to type '(compareFn?: ((a: string | number, b: string | number) => number) | undefined) => this'.",
      "    Type 'number' is not assignable to type 'this'.",
      "      'this' could be instantiated with an arbitrary type which could be unrelated to 'number'.",
      "implements-tuple.ts(2,98): error TS2416: Property 'sort' in type 'C' is not assignable to the same property in base type '(string | number)[]'.",
      "  Type '() => Tup' is not assignable to type '(compareFn?: ((a: string | number, b: string | number) => number) | undefined) => this'.",
      "    Type 'Tup' is not assignable to type 'this'.",
      "      'Tup' is assignable to the constraint of type 'this', but 'this' could be instantiated with a different subtype of constraint 'C'.",
      "implements-tuple.ts(2,98): error TS2416: Property 'sort' in type 'C' is not assignable to the same property in base type '[number, string]'.",
      "  Type '() => Tup' is not assignable to type '(compareFn?: ((a: string | number, b: string | number) => number) | undefined) => this'.",
      "    Type 'Tup' is not assignable to type 'this'.",
      "      'Tup' is assignable to the constraint of type 'this', but 'this' could be instantiated with a different subtype of constraint 'C'.",
      "intersection-with-sort.ts(9,14): error TS2322: Type 'C' is not assignable to type 'never'.",
      "intersection-with-sort.ts(10,14): error TS2322: Type 'D' is not assignable to type 'never'.",
      "intersection-with-sort.ts(11,14): error TS2322: Type '[number, string] & { x: 1; sort(): unknown; }' is not assignable to type 'never'.",
      "own-sort.ts(3,24): error TS2416: Property 'sort' in type 'C' is not assignable to the same property in base type '[number, string]'.",
      "  Type '() => Tup' is not assignable to type '(compareFn?: ((a: string | number, b: string | number) => number) | undefined) => this'.",
      "    Type 'Tup' is not assignable to type 'this'.",
      "      'Tup' is assignable to the constraint of type 'this', but 'this' could be instantiated with a different subtype of constraint 'C'.",
      "super.ts(3,36): error TS2322: Type 'this' is not assignable to type 'never'.",
      "  Type 'C' is not assignable to type 'never'.",
      "this-of-fill.ts(4,43): error TS2322: Type 'this' is not assignable to type 'never'.",
      "  Type 'C' is not assignable to type 'never'.",
      "this-of-fill.ts(6,14): error TS2322: Type 'C' is not assignable to type 'never'.",
      "this-of-fill.ts(9,14): error TS2322: Type 'I' is not assignable to type 'never'.",
      "type-parameter-in-class-expression.ts(2,10): error TS2415: Class '(Anonymous class)' incorrectly extends base class 'T'.",
      "  '(Anonymous class)' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint '[number, string]'.",
      "type-parameter-in-class-expression.ts(2,45): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[number, string]' is not assignable to type 'never'.",
      "type-parameter-of-constructor.ts(2,9): error TS2415: Class 'M' incorrectly extends base class 'T'.",
      "  'M' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint '[number, string]'.",
      "type-parameter-of-constructor.ts(2,38): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[number, string]' is not assignable to type 'never'.",
      "type-parameter.ts(4,9): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[number, string]' is not assignable to type 'never'.",
    ],
  ],
  [
    "a type variable constrained to a tuple as the source of a comparison",
    {
      "method-returns-type-variable.ts": `export function f<T extends [number, string]>(t: T) {
  const x: { sort(): T } = t;
  const y: never = t.sort();
  return x;
}
`,
      "intersection-constraint.ts": `export function f<T extends [number, string] & { x: 1 }>(t: T) {
  const x: { sort(): T } = t;
  return x;
}
`,
      "inferred-from-sort.ts": `declare function g<U>(x: { sort(): U }): U;
export function f<T extends [number, string]>(t: T) { const n: never = g(t); }
`,
      "intersection-of-two-tuples.ts": `export function g<T extends [number] & [number, ...number[]]>(t: T) { const a: never = t.sort(); }
`,
      "interface-of-tuple.ts": `type Tup = [number, string];
interface I extends Tup {}
export function f<T extends I>(t: T) {
  const x: { sort(): T } = t;
  return x;
}
`,
      "class-of-tuple.ts": `type Tup = [number, string];
declare const base: new () => Tup;
class C extends base {}
export function f<T extends C>(t: T) {
  const x: { sort(): T } = t;
  return x;
}
`,
      "interface-of-tuple-fill.ts": `type Tup = [number, string];
interface I extends Tup {}
export function g<T extends I>(t: T): { fill(value: number | string, start?: number, end?: number): T } { return t; }
`,
      "class-of-tuple-fill.ts": `type Tup = [number, string];
declare const base: new () => Tup;
class C extends base {}
export function g<T extends C>(t: T): { fill(value: number | string, start?: number, end?: number): T } { return t; }
`,
      "interface-of-intersection.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface J { fill(value: number | string, start?: number, end?: number): this }
interface I0 extends X {}
export function f<T extends I0>(t: T): J { const j: { fill(value: number | string, start?: number, end?: number): T } = t; return t; }
`,
      "interface-of-intersection-sort.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface J { sort(compareFn?: (a: string | number, b: string | number) => number): this }
interface I extends X { y: 1 }
export function f<T extends I>(t: T): void { const j: J = t; const s: { sort(): T } = t; }
`,
      "interface-of-intersection-fill.ts": `type Tup = [number, string];
type X = Tup & { extra: 1 };
interface J { fill(value: number | string, start?: number, end?: number): this }
interface I extends X { y: 1 }
export function f(i: I): J { return i; }
export function g<T extends I>(t: T): { fill(value: number | string, start?: number, end?: number): T } { return t; }
`,
      "intersected-with-its-constraint.ts": `export function f<T extends [1, "a"]>(x: T & [1, "a"]) { const a: never = x.sort(); return a; }
export function g<T extends [1, "a"]>(x: T & [1, "a"]) { const b = x[2]; return b; }
export function h<T extends [1, "a"]>(x: T & [1, "a"]) { const c: never = x.length; return c; }
declare function inf<U>(x: [U, unknown]): U;
export function i<T extends [1, "a"]>(x: T & [1, "a"]) { const d: never = inf(x); return d; }
export function j<T extends [1, "a"]>(x: T & [1, "a"]) { const y: { zz: 1 } = x; return y; }
`,
      "union-of-type-variables.ts": `export function f<T extends [number, string] & { sort(): unknown }, U extends [number, string] & { sort(): unknown }>(t: T, u: U, tu: T | U) {
  const a: never = t.sort();
  const b: never = u.sort();
  const c: never = tu.sort();
}
`,
      "union-of-type-variables-with-property.ts": `export function f<T extends [number, string] & { x: 1 }, U extends [number, string] & { x: 1 }>(t: T, u: U, tu: T | U) {
  const a: never = t.sort();
  const b: never = u.sort();
  const c: never = tu.sort();
  const d: never = tu.x;
}
`,
      "intersected-with-empty-object.ts": `function f<T extends [number, string]>(x: T & {}) {
  const y: number = x.sort();
  const z: number = x.reverse();
  return [y, z];
}
export { f };
`,
      "generic-element.ts": `interface HasSort<Q> { sort(): Q }
export function f<X, T extends [X]>(t: T) { const h: HasSort<T> = t; return h; }
export function g<X, T extends [X]>(t: T) { const h: HasSort<X> = t; return h; }
`,
      "generic-element-and-comparer.ts": `interface HasSort<A, R> { sort(compareFn?: (a: A, b: A) => number): R }
export function f<U, T extends [U]>(t: T): HasSort<U, T> { return t; }
export function g<U, T extends [U]>(t: T): HasSort<U, U> { return t; }
`,
      "intersection-constraint-with-generic-element.ts": `interface Box<A> { sort(compareFn?: (a: A, b: A) => number): this; extra?: A }
export function f<U, T extends [U] & Box<U>>(t: T, b: Box<U>) { b = t; const n: never = t.sort(); return [b, n]; }
export function g<U, T extends [U, U]>(t: T, u: T & Box<U>) { const m: never = u.sort(); const k: never = t.sort(); return [m, k]; }
`,
    },
    [
      "generic-element-and-comparer.ts(3,60): error TS2322: Type 'T' is not assignable to type 'HasSort<U, U>'.",
      "  Type '[U]' is not assignable to type 'HasSort<U, U>'.",
      "    The types returned by 'sort(...)' are incompatible between these types.",
      "      Type 'T' is not assignable to type 'U'.",
      "        'U' could be instantiated with an arbitrary type which could be unrelated to 'T'.",
      "generic-element.ts(3,51): error TS2322: Type 'T' is not assignable to type 'HasSort<X>'.",
      "  Type '[X]' is not assignable to type 'HasSort<X>'.",
      "    The types returned by 'sort(...)' are incompatible between these types.",
      "      Type 'T' is not assignable to type 'X'.",
      "        'X' could be instantiated with an arbitrary type which could be unrelated to 'T'.",
      "inferred-from-sort.ts(2,61): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[number, string]' is not assignable to type 'never'.",
      "intersected-with-empty-object.ts(2,9): error TS2322: Type 'T' is not assignable to type 'number'.",
      "  Type '[number, string]' is not assignable to type 'number'.",
      "intersected-with-empty-object.ts(3,9): error TS2322: Type '(string | number)[]' is not assignable to type 'number'.",
      "intersected-with-its-constraint.ts(1,64): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[1, \"a\"]' is not assignable to type 'never'.",
      "intersected-with-its-constraint.ts(3,64): error TS2322: Type '2' is not assignable to type 'never'.",
      "intersected-with-its-constraint.ts(5,64): error TS2322: Type '1' is not assignable to type 'never'.",
      "intersected-with-its-constraint.ts(6,64): error TS2322: Type 'T & [1, \"a\"]' is not assignable to type '{ zz: 1; }'.",
      "  Property 'zz' is missing in type '[1, \"a\"] & [1, \"a\"]' but required in type '{ zz: 1; }'.",
      "intersection-constraint-with-generic-element.ts(2,78): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[U] & Box<U>' is not assignable to type 'never'.",
      "intersection-constraint-with-generic-element.ts(3,69): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[U, U]' is not assignable to type 'never'.",
      "intersection-constraint-with-generic-element.ts(3,96): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[U, U]' is not assignable to type 'never'.",
      "intersection-of-two-tuples.ts(1,77): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[number] & [number, ...number[]]' is not assignable to type 'never'.",
      "method-returns-type-variable.ts(3,9): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[number, string]' is not assignable to type 'never'.",
      "union-of-type-variables-with-property.ts(2,9): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[number, string] & { x: 1; }' is not assignable to type 'never'.",
      "union-of-type-variables-with-property.ts(3,9): error TS2322: Type 'U' is not assignable to type 'never'.",
      "  Type '[number, string] & { x: 1; }' is not assignable to type 'never'.",
      "union-of-type-variables-with-property.ts(4,9): error TS2322: Type 'T | U' is not assignable to type 'never'.",
      "  Type 'T' is not assignable to type 'never'.",
      "    Type '[number, string] & { x: 1; }' is not assignable to type 'never'.",
      "union-of-type-variables-with-property.ts(5,9): error TS2322: Type '1' is not assignable to type 'never'.",
      "union-of-type-variables.ts(2,9): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[number, string] & { sort(): unknown; }' is not assignable to type 'never'.",
      "union-of-type-variables.ts(3,9): error TS2322: Type 'U' is not assignable to type 'never'.",
      "  Type '[number, string] & { sort(): unknown; }' is not assignable to type 'never'.",
      "union-of-type-variables.ts(4,9): error TS2322: Type 'T | U' is not assignable to type 'never'.",
      "  Type 'T' is not assignable to type 'never'.",
      "    Type '[number, string] & { sort(): unknown; }' is not assignable to type 'never'.",
    ],
  ],
  [
    "a type argument for a type parameter constrained to a tuple",
    {
      "call.ts": `type Tup = [number, string];
type X = Pick<Tup, keyof Tup> & { extra: 1 };
declare function f<T extends Tup>(): void;
f<X>();
export {};
`,
      "default.ts": `type Tup = [number, string];
type X = Pick<Tup, keyof Tup> & { extra: 1 };
export type G<T extends Tup = X> = T;
`,
      "alias-and-class.ts": `type Tup = [number, string];
type X = Pick<Tup, keyof Tup> & { extra: 1 };
type G<T extends Tup> = T;
export type Y = G<X>;
declare class K<T extends Tup> { x: T }
export const k = new K<X>();
export type Z = K<X>;
`,
      "inferred.ts": `type Tup = [number, string];
type X = Pick<Tup, keyof Tup> & { extra: 1 };
declare function f<T extends Tup>(x: T): T;
declare const x: X;
export const r: never = f(x);
`,
    },
    [
      "alias-and-class.ts(6,24): error TS2344: Type 'X' does not satisfy the constraint '[number, string]'.",
      "  The types returned by 'sort(...)' are incompatible between these types.",
      "    Type 'Tup' is not assignable to type 'X'.",
      "      Property 'extra' is missing in type '[number, string]' but required in type '{ extra: 1; }'.",
      "call.ts(4,3): error TS2344: Type 'X' does not satisfy the constraint '[number, string]'.",
      "  The types returned by 'sort(...)' are incompatible between these types.",
      "    Type 'Tup' is not assignable to type 'X'.",
      "      Property 'extra' is missing in type '[number, string]' but required in type '{ extra: 1; }'.",
      "default.ts(3,31): error TS2344: Type 'X' does not satisfy the constraint '[number, string]'.",
      "  The types returned by 'sort(...)' are incompatible between these types.",
      "    Type 'Tup' is not assignable to type 'X'.",
      "      Property 'extra' is missing in type '[number, string]' but required in type '{ extra: 1; }'.",
      "inferred.ts(5,14): error TS2322: Type 'Tup' is not assignable to type 'never'.",
    ],
  ],
  [
    "a type variable whose constraint has a property of type never",
    {
      "in-intersections.ts": `export function f<T extends { 0: 2 } & { 0: 3 }>(x: [1] & T) { return x.length; }
export function g<T extends { 0: 2 } & { 0: 3 }>(x: T & "a") { return x.length; }
export function h<T extends { 0: 2 } & { 0: 3 }>(x: T & { y: 1 }) { return x.y; }
`,
      "with-length.ts": `export function f1<T extends { 0: 2 } & { 0: 3 }>(x: { length: 1 } & T) { return x.length; }
export function f2<T extends { 0: 2 } & { 0: 3 }>(x: [1] & T) { return x.length; }
export function f3<T extends { 0: 2 } & { 0: 3 }>(x: readonly [1] & T) { return x.length; }
export function f4<T extends { 0: 2 } & { 0: 3 }>(x: number[] & T) { return x.length; }
export function f5<T extends { q: 2 } & { q: 3 }>(x: [1] & T) { const y: 5 = x; return y; }
`,
      "with-other-constraints.ts": `export function f1(x: [1] & { 0: 2 }) { return x.length; }
export function f2<T extends { 0: 2 }>(x: [1] & T) { return x.length; }
export function f3<T extends { 0: 2 } & { 0: 3 }>(x: [1] & T) { return x.length; }
export function f4<T extends { 0: 2 } & { q: 3 }>(x: [1] & T) { return x.length; }
`,
    },
    [
      "in-intersections.ts(1,73): error TS2339: Property 'length' does not exist on type '[1] & T'.",
      "in-intersections.ts(2,73): error TS2339: Property 'length' does not exist on type 'T & \"a\"'.",
      "in-intersections.ts(3,78): error TS2339: Property 'y' does not exist on type 'T & { y: 1; }'.",
      "with-length.ts(1,84): error TS2339: Property 'length' does not exist on type '{ length: 1; } & T'.",
      "with-length.ts(2,74): error TS2339: Property 'length' does not exist on type '[1] & T'.",
      "with-length.ts(3,83): error TS2339: Property 'length' does not exist on type 'readonly [1] & T'.",
      "with-length.ts(4,79): error TS2339: Property 'length' does not exist on type 'number[] & T'.",
      "with-other-constraints.ts(1,50): error TS2339: Property 'length' does not exist on type 'never'.",
      "  The intersection '[1] & { 0: 2; }' was reduced to 'never' because property '0' has conflicting types in some constituents.",
      "with-other-constraints.ts(2,63): error TS2339: Property 'length' does not exist on type 'never'.",
      "  The intersection '[1] & T' was reduced to 'never' because property '0' has conflicting types in some constituents.",
      "with-other-constraints.ts(3,74): error TS2339: Property 'length' does not exist on type '[1] & T'.",
      "with-other-constraints.ts(4,74): error TS2339: Property 'length' does not exist on type 'never'.",
      "  The intersection '[1] & T' was reduced to 'never' because property '0' has conflicting types in some constituents.",
    ],
  ],
  [
    "base types whose members have the same `this` either way",
    {
      "readonly-tuple-and-array.ts": `type Tup = readonly [number, string];
interface I extends Tup, ReadonlyArray<number | string> {}
export {};
`,
      "readonly-tuple-and-array-declares-length.ts": `type Tup = readonly [number, string];
interface I extends Tup, ReadonlyArray<number | string> { length: 2 }
export {};
`,
      "intersection-with-type-parameter.ts": `interface A { a: string }
type Both<T> = T & { b: 1 };
interface Clash<T extends { a: number }> extends Both<T>, A {}
export {};
`,
      "type-parameter-with-identical-property.ts": `interface A { a: string }
interface Clash<T extends { a: string }> extends T, A {}
declare const c: Clash<{ a: string }>;
export const n: never = c.a;
`,
      "intersection-with-type-parameter-this-of-method.ts": `interface Foo { m(): this }
type Both<T> = T & { b: 1 };
interface I<T extends Foo> extends Both<T> {}
export function f<T extends Foo>(i: I<T>) { const n: never = i.m(); }
`,
      "intersection-with-tuple-type-parameter.ts": `type Both<T> = T & { b: 1 };
interface I<T extends [number, string]> extends Both<T> {}
export function f<T extends [number, string]>(i: I<T>) { const n: never = i.sort(); }
`,
      "intersection-with-tuple-type-parameter-and-returns-this.ts": `type Both<T> = T & { b: 1 };
interface J { fill(value: number | string, start?: number, end?: number): this }
interface I<T extends [number, string]> extends Both<T>, J {}
export {};
`,
      "array-type-variable.ts": `export function f<T extends number[]>(t: T) {
  const x: { sort(): T } = t;
  return x;
}
`,
      "own-fill-returns-this.ts": `type Tup = [number, string];
interface I extends Tup { fill(value: number | string, start?: number, end?: number): this }
export {};
`,
      "tuple-alone.ts": `type Tup = [number, string];
interface I extends Tup {}
declare const i: I;
export const n: never = i.sort();
export const m: never = i.fill(0);
`,
      "class-of-tuple-alone.ts": `type Tup = [number, string];
declare const base: new () => Tup;
class C extends base {}
declare const c: C;
export const n: never = c.sort();
`,
      "sort-returns-this.ts": `type Tup = [number, string];
interface J { sort(): this }
interface I extends Tup, J {}
export {};
`,
    },
    [
      "class-of-tuple-alone.ts(5,14): error TS2322: Type 'C' is not assignable to type 'never'.",
      "intersection-with-tuple-type-parameter-and-returns-this.ts(3,11): error TS2320: Interface 'I<T>' cannot simultaneously extend types 'Both<T>' and 'J'.",
      "  Named property 'fill' of types 'Both<T>' and 'J' are not identical.",
      "intersection-with-tuple-type-parameter.ts(2,11): error TS2430: Interface 'I<T>' incorrectly extends interface 'Both<T>'.",
      "  Type 'I<T>' is not assignable to type 'T'.",
      "    'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint '[number, string]'.",
      "intersection-with-tuple-type-parameter.ts(3,64): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type '[number, string]' is not assignable to type 'never'.",
      "intersection-with-type-parameter-this-of-method.ts(3,11): error TS2430: Interface 'I<T>' incorrectly extends interface 'Both<T>'.",
      "  Type 'I<T>' is not assignable to type 'T'.",
      "    'I<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint 'Foo'.",
      "intersection-with-type-parameter-this-of-method.ts(4,51): error TS2322: Type 'T' is not assignable to type 'never'.",
      "  Type 'Foo' is not assignable to type 'never'.",
      "intersection-with-type-parameter.ts(3,11): error TS2320: Interface 'Clash<T>' cannot simultaneously extend types 'Both<T>' and 'A'.",
      "  Named property 'a' of types 'Both<T>' and 'A' are not identical.",
      "readonly-tuple-and-array.ts(2,11): error TS2320: Interface 'I' cannot simultaneously extend types 'Tup' and 'readonly (string | number)[]'.",
      "  Named property 'length' of types 'Tup' and 'readonly (string | number)[]' are not identical.",
      "sort-returns-this.ts(3,11): error TS2320: Interface 'I' cannot simultaneously extend types 'Tup' and 'J'.",
      "  Named property 'sort' of types 'Tup' and 'J' are not identical.",
      "tuple-alone.ts(4,14): error TS2322: Type 'I' is not assignable to type 'never'.",
      "tuple-alone.ts(5,14): error TS2322: Type 'I' is not assignable to type 'never'.",
      "type-parameter-with-identical-property.ts(2,11): error TS2884: Interface 'Clash<T>' cannot extend type parameter 'T'.",
      "  'Clash<T>' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype of constraint '{ a: string; }'.",
      "type-parameter-with-identical-property.ts(4,14): error TS2322: Type 'string' is not assignable to type 'never'.",
    ],
  ],
])("%s", async (_, files, diagnostics) => {
  using dir = tempDir("check-tuples-with-a-this-argument", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  // The check of another file can be the first to resolve the members of a type that the files share.
  for (const threads of ["--threads=1", "--threads=8"]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", threads];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const told = stdout.split("\n").filter(line => line !== "");
    expect({ threads, diagnostics: told, exitCode }).toEqual({ threads, diagnostics, exitCode: 1 });
  }
});
