// The base types of a class lead back to the class through a type argument that reads one of its members. On the way
// TypeScript resolves the members of a reference to the class that has a `this` argument, before it has the base
// types. That reference keeps what it gets, so it has no inherited member afterwards. The declared type is resolved
// again.
//
// The last rows have a base class that reads the class while it resolves its own index signatures or binds its own
// computed member names. There the reference to the base class that the request makes keeps what it gets.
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

// The errors are those of `tsc --singleThreaded`, TypeScript 7.1.1-rc. With several checkers, what tsc reports for a cycle
// through two files depends on which checker gets which file. A row can set compiler options of its own.
test.concurrent.each<[string, Record<string, string>, string[], Record<string, boolean>?]>([
  [
    "a class whose base type argument reads a property of the class",
    {
      "a.ts": `class G<P> { p!: P }
export class F8 extends G<F8["self"]> { self = this.p }
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,14): error TS2741: Property 'p' is missing in type 'F8' but required in type 'G<any>'.",
      "a.ts(2,41): error TS7022: 'self' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,53): error TS2339: Property 'p' does not exist on type 'F8'.",
    ],
  ],
  [
    "a later read of the inherited property through `this`",
    {
      "a.ts": `class G<P> { p!: P }
export class F8 extends G<F8["self"]> { self = this.p; m() { return this.p; } }
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,14): error TS2741: Property 'p' is missing in type 'F8' but required in type 'G<any>'.",
      "a.ts(2,41): error TS7022: 'self' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,53): error TS2339: Property 'p' does not exist on type 'F8'.",
      "a.ts(2,74): error TS2339: Property 'p' does not exist on type 'F8'.",
    ],
  ],
  [
    "an interface that the class implements with the inherited property",
    {
      "a.ts": `class G<P> { p!: P }
interface HasP { p: unknown }
export class F8 extends G<F8["self"]> implements HasP { self = this.p }
`,
    },
    [
      "a.ts(3,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(3,14): error TS2420: Class 'F8' incorrectly implements interface 'HasP'.",
      "a.ts(3,14): error TS2741: Property 'p' is missing in type 'F8' but required in type 'G<any>'.",
      "a.ts(3,57): error TS7022: 'self' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(3,69): error TS2339: Property 'p' does not exist on type 'F8'.",
    ],
  ],
  [
    "a class merged with an interface that has the base type",
    {
      "a.ts": `interface G<P> { p: P }
interface F8 extends G<F8["self"]> {}
class F8 { self = this.p; m() { return this.p } }
export {};
`,
    },
    [
      "a.ts(2,11): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,11): error TS2741: Property 'p' is missing in type 'F8' but required in type 'G<any>'.",
      "a.ts(3,7): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(3,12): error TS7022: 'self' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(3,24): error TS2339: Property 'p' does not exist on type 'F8'.",
      "a.ts(3,45): error TS2339: Property 'p' does not exist on type 'F8'.",
    ],
  ],
  [
    "two base types, of which the first is resolved",
    {
      "a.ts": `interface A { a: number }
interface B<P> { b: P }
interface F8 extends A, B<F8["self"]> {}
class F8 { self = this.b; m() { return [this.a, this.b] } }
export {};
`,
    },
    [
      "a.ts(3,11): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(3,11): error TS2741: Property 'b' is missing in type 'F8' but required in type 'B<any>'.",
      "a.ts(4,7): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(4,12): error TS7022: 'self' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(4,24): error TS2339: Property 'b' does not exist on type 'F8'.",
      "a.ts(4,54): error TS2339: Property 'b' does not exist on type 'F8'.",
    ],
  ],
  [
    "a derived class that reads its `this` while the base types are resolved",
    {
      "a.ts": `class G<P> { p!: P }
declare const f: F8;
export const first = f.self;
class F8 extends G<D["x"]> { self = 1; constructor() { super() } }
class D extends F8 { x = this.p; m() { return this.p; } }
declare const d: D;
export const q = d.p;
`,
    },
    [
      "a.ts(4,7): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(5,7): error TS2310: Type 'D' recursively references itself as a base type.",
      "a.ts(5,22): error TS7022: 'x' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(5,31): error TS2339: Property 'p' does not exist on type 'D'.",
      "a.ts(5,52): error TS2339: Property 'p' does not exist on type 'D'.",
      "a.ts(7,20): error TS2339: Property 'p' does not exist on type 'D'.",
    ],
  ],
  [
    "a derived class that reads `super` while the base types are resolved",
    {
      "a.ts": `class G<P> { p!: P; g() { return 1 } }
declare const f: F8;
export const first = f.self;
class F8 extends G<D["x"]> { self = 1; constructor() { super() } }
class D extends F8 { x = super.g(); m() { return super.g(); } }
declare const d: D;
export const q = d.p;
`,
    },
    [
      "a.ts(4,7): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(5,7): error TS2310: Type 'D' recursively references itself as a base type.",
      "a.ts(5,22): error TS7022: 'x' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(5,32): error TS2339: Property 'g' does not exist on type 'F8'.",
      "a.ts(5,56): error TS2339: Property 'g' does not exist on type 'F8'.",
      "a.ts(7,20): error TS2339: Property 'p' does not exist on type 'D'.",
    ],
  ],
  [
    "a derived class that reads another inherited property on the way",
    {
      "a.ts": `class G<P> { p!: P }
declare const f: F8;
export const v = f.self;
class F8 extends G<D["d"]> { constructor() { super(); } self = 1 }
class D extends F8 { d = this.self; m() { return this.p; } }
`,
    },
    [
      "a.ts(4,7): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(5,7): error TS2310: Type 'D' recursively references itself as a base type.",
      "a.ts(5,22): error TS7022: 'd' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(5,55): error TS2339: Property 'p' does not exist on type 'D'.",
    ],
  ],
  [
    "a class two levels below",
    {
      "a.ts": `class G<P> { p!: P }
declare const f: F8;
export const first = f.self;
class F8 extends G<E["k"]> { self = 1; constructor() { super() } }
class D extends F8 { x = 1 }
class E extends D { k = 1; m() { return this.p; } }
declare const e: E;
export const q = e.p;
`,
    },
    [
      "a.ts(4,7): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(5,7): error TS2310: Type 'D' recursively references itself as a base type.",
      "a.ts(6,7): error TS2310: Type 'E' recursively references itself as a base type.",
      "a.ts(8,20): error TS2339: Property 'p' does not exist on type 'E'.",
    ],
  ],
  [
    "a derived class that reads no `this` on the way",
    {
      "a.ts": `class G<P> { p!: P }
declare const f: F8;
export const first = f.self;
class F8 extends G<D["x"]> { self = 1; constructor() { super() } }
class D extends F8 { x = 1; m() { return this.p; } }
declare const d: D;
export const q = d.p;
`,
    },
    [
      "a.ts(4,7): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(5,7): error TS2310: Type 'D' recursively references itself as a base type.",
      "a.ts(7,20): error TS2339: Property 'p' does not exist on type 'D'.",
    ],
  ],
  [
    "a derived class whose property is read from outside",
    {
      "a.ts": `class G<P> { p!: P }
declare const f: F8;
export const v = f.self;
class F8 extends G<D["d"]> { constructor() { super(); } self = 1 }
class D extends F8 { d = 1; m() { return this.p; } }
declare const dd: D;
export const q: never = dd.p;
`,
    },
    [
      "a.ts(4,7): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(5,7): error TS2310: Type 'D' recursively references itself as a base type.",
      "a.ts(7,14): error TS2322: Type 'any' is not assignable to type 'never'.",
      "a.ts(7,28): error TS2339: Property 'p' does not exist on type 'D'.",
    ],
  ],
  [
    "a derived class whose constructor reads `this` in a default",
    {
      "a.ts": `class G<P> { p?: P }
declare const f: F8;
export const first = f.self;
class F8 extends G<ConstructorParameters<typeof D>[0]> { self = 1; constructor() { super() } }
class D extends F8 { x = 1; constructor(a = this.self) { super() } }
declare const d: D;
export const q = d.p;
`,
    },
    [
      "a.ts(4,7): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(5,7): error TS2310: Type 'D' recursively references itself as a base type.",
      "a.ts(5,41): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(5,45): error TS17009: 'super' must be called before accessing 'this' in the constructor of a derived class.",
    ],
  ],
  [
    "an interface of a class with a second base type that reads the class",
    {
      "a.ts": `type Rec<T> = { r: T };
interface Other<T> { o: T }
declare const base: Base;
export const first = base.b;
interface Base extends Rec<H["k"]> { b: 1 }
class H { k = 1; k2 = 2; m() { return [this.b, this.r, this.o]; } }
interface H extends Base, Other<H["k2"]> {}
`,
    },
    [
      "a.ts(5,11): error TS2310: Type 'Base' recursively references itself as a base type.",
      "a.ts(6,7): error TS2310: Type 'H' recursively references itself as a base type.",
      "a.ts(7,11): error TS2310: Type 'H' recursively references itself as a base type.",
    ],
  ],
  [
    "a generic derived class with a second base type that reads it",
    {
      "a.ts": `class G<P> { p!: P }
interface Other<T> { o: T }
declare const f: F8<string>;
export const first = f.self;
class F8<T> extends G<D<T>["x"]> { self = 1; t!: T; constructor() { super() } }
class D<T> extends F8<T> { x = 1; y = 2; m() { return [this.p, this.self, this.o, this.t]; } }
interface D<T> extends Other<D<T>["y"]> {}
declare const d: D<string>;
export const q = [d.p, d.self, d.o];
`,
    },
    [
      "a.ts(5,7): error TS2310: Type 'F8<T>' recursively references itself as a base type.",
      "a.ts(6,7): error TS2310: Type 'D<T>' recursively references itself as a base type.",
      "a.ts(7,11): error TS2310: Type 'D<T>' recursively references itself as a base type.",
    ],
  ],
  [
    "a class in another file",
    {
      "a.ts": `import { F8 } from "./b";
export const early = (f: F8) => f.self;
export class D extends F8 { d() { return this.p; } }
`,
      "b.ts": `class G<P> { p!: P }
export class F8 extends G<F8["self"]> { self = this.p; m() { return this.p } }
`,
    },
    [
      "b.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "b.ts(2,14): error TS2741: Property 'p' is missing in type 'F8' but required in type 'G<any>'.",
      "b.ts(2,41): error TS7022: 'self' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "b.ts(2,53): error TS2339: Property 'p' does not exist on type 'F8'.",
      "b.ts(2,74): error TS2339: Property 'p' does not exist on type 'F8'.",
    ],
  ],
  [
    "a property whose initializer tests `this`",
    {
      "a.ts": `class G<P> { }
export class F8 extends G<[F8["a"], F8["b"]]> { q = 1; a = this.q; b = this ? 1 : 2 }
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,56): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,68): error TS7022: 'b' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  ],
  [
    "a property whose initializer is `this && 1`",
    {
      "a.ts": `class G<P> { }
export class F8 extends G<[F8["a"], F8["b"]]> { q = 1; a = this.q; b = this && 1 }
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,56): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,68): error TS7022: 'b' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  ],
  [
    "a property whose initializer adds to `this`",
    {
      "a.ts": `class G<P> { }
export class F8 extends G<[F8["a"], F8["b"]]> { q = 1; a = this.q; b = this + 1 }
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,56): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,68): error TS7022: 'b' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,72): error TS2365: Operator '+' cannot be applied to types 'this' and 'number'.",
    ],
  ],
  [
    "a property whose initializer reads a private name that is not declared",
    {
      "a.ts": `class G<P> { }
export class F8 extends G<[F8["a"], F8["b"]]> { q = 1; a = this.q; b = this.#nope }
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,56): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,77): error TS2339: Property '#nope' does not exist on type 'F8'.",
    ],
  ],
  [
    "an async method that returns `this`",
    {
      "a.ts": `class G<P> { }
export class F8 extends G<[F8["a"], F8["b"]]> { q = 1; a = this.q; b = this.load(); async load() { return this } }
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,56): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,68): error TS7022: 'b' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,91): error TS7023: 'load' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
    ],
  ],
  [
    "an async method that awaits `this`",
    {
      "a.ts": `class G<P> { }
export class F8 extends G<[F8["a"], F8["b"]]> { q = 1; a = this.q; b = this.load(); async load() { return await this } }
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,56): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,68): error TS7022: 'b' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,91): error TS7023: 'load' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
    ],
  ],
  [
    "an async arrow function that returns `this`",
    {
      "a.ts": `class G<P> { }
export class F8 extends G<[F8["a"], F8["b"]]> { q = 1; a = this.q; b = (async () => this)() }
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,56): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,68): error TS7022: 'b' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,73): error TS7024: Function implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
    ],
  ],
  [
    "an async generator that yields `this`",
    {
      "a.ts": `class G<P> { }
export class F8 extends G<[F8["a"], F8["b"]]> { q = 1; a = this.q; b = this.gen(); async *gen() { yield this } }
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,56): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,68): error TS7022: 'b' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,91): error TS7023: 'gen' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
    ],
  ],
  [
    "a base class expression in parentheses",
    {
      "a.ts": `class G<P> { }
export class F8 extends (G)<[F8["a"], F8["b"]]> { q = 1; a = this.q; b = this.load(); async load() { return this } }
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,58): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  ],
  [
    "a use of the property outside the class",
    {
      "a.ts": `class G<P> { }
export class F8 extends G<[F8["a"], F8["b"]]> { q = 1; a = this.q; b = this ? 1 : 2 }
export const s: string = new F8().b;
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,56): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,68): error TS7022: 'b' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  ],
  [
    "`this` as an argument after the property reads itself",
    {
      "a.ts": `class G<P> { p!: P }
declare function takeG(g: G<any>): 1;
export class F8 extends G<F8["self"]> {
  self = [this.self, takeG(this)];
  n(): G<any> { return this }
}
`,
    },
    [
      "a.ts(3,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(3,14): error TS2741: Property 'p' is missing in type 'F8' but required in type 'G<any>'.",
      "a.ts(4,3): error TS7022: 'self' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(4,16): error TS2729: Property 'self' is used before its initialization.",
    ],
  ],
  [
    "`this` as an argument after the property reads the inherited property",
    {
      "a.ts": `class G<P> { p!: P }
declare function takeG(g: G<any>): 1;
export class F8 extends G<F8["self"]> {
  self = [this.p, takeG(this)];
  n(): G<any> { return this }
  m() { return takeG(this) }
}
`,
    },
    [
      "a.ts(3,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(3,14): error TS2741: Property 'p' is missing in type 'F8' but required in type 'G<any>'.",
      "a.ts(4,3): error TS7022: 'self' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(4,16): error TS2339: Property 'p' does not exist on type 'F8'.",
      "a.ts(4,25): error TS2345: Argument of type 'this' is not assignable to parameter of type 'G<any>'.",
      "a.ts(5,17): error TS2322: Type 'this' is not assignable to type 'G<any>'.",
      "a.ts(6,22): error TS2345: Argument of type 'this' is not assignable to parameter of type 'G<any>'.",
    ],
  ],
  [
    "`this satisfies` the base type",
    {
      "a.ts": `class G<P> { p!: P }
export class F8 extends G<F8["self"]> { self = [(this satisfies G<any>), this.self]; n() { return this.p } }
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,14): error TS2741: Property 'p' is missing in type 'F8' but required in type 'G<any>'.",
      "a.ts(2,41): error TS7022: 'self' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,55): error TS1360: Type 'this' does not satisfy the expected type 'G<any>'.",
      "a.ts(2,79): error TS2729: Property 'self' is used before its initialization.",
      "a.ts(2,104): error TS2339: Property 'p' does not exist on type 'F8'.",
    ],
  ],
  [
    "a base constructor with a construct signature",
    {
      "a.ts": `class G<P> { p!: P }
declare const Base: new <P>() => G<P>;
export class F8 extends Base<F8["self"]> { self = this.p; m() { return this.p } }
`,
    },
    [
      "a.ts(3,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(3,14): error TS2741: Property 'p' is missing in type 'F8' but required in type 'G<any>'.",
      "a.ts(3,44): error TS7022: 'self' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(3,56): error TS2339: Property 'p' does not exist on type 'F8'.",
      "a.ts(3,77): error TS2339: Property 'p' does not exist on type 'F8'.",
    ],
  ],
  [
    "an `override` member of a class that extends the class",
    {
      "a.ts": `class G<P> { p!: P; k = 1 }
export class F8 extends G<F8["self"]> {
  constructor() { super() }
  self = (null! as D).d();
}
class D extends F8 {
  d() { return this.p }
  override k = 2;
}
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(4,3): error TS7022: 'self' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(6,7): error TS2310: Type 'D' recursively references itself as a base type.",
      "a.ts(7,3): error TS7023: 'd' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "a.ts(7,21): error TS2339: Property 'p' does not exist on type 'D'.",
      "a.ts(8,12): error TS4113: This member cannot have an 'override' modifier because it is not declared in the base class 'F8'.",
    ],
  ],
  [
    "a member of a class that extends the class, with `noImplicitOverride`",
    {
      "a.ts": `class G<P> { p!: P; k = 1 }
export class F8 extends G<F8["self"]> {
  constructor() { super() }
  self = (null! as D).d();
}
class D extends F8 {
  d() { return this.p }
  k = 2;
}
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(4,3): error TS7022: 'self' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(6,7): error TS2310: Type 'D' recursively references itself as a base type.",
      "a.ts(7,3): error TS7023: 'd' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "a.ts(7,21): error TS2339: Property 'p' does not exist on type 'D'.",
    ],
    { noImplicitOverride: true },
  ],
  [
    "an interface whose tuple base type reads a property of the class it merges with",
    {
      "a.ts": `type Tup<P> = [P, string];
interface F8 extends Tup<F8["self"]> {}
class F8 { self = this.sort(); m() { return this.sort() } }
declare const f: F8;
export const q: never = f.sort();
`,
    },
    [
      "a.ts(2,11): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,11): error TS2430: Interface 'F8' incorrectly extends interface '[any, string]'.",
      "a.ts(3,7): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(3,12): error TS7022: 'self' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(3,24): error TS2339: Property 'sort' does not exist on type 'F8'.",
      "a.ts(3,50): error TS2339: Property 'sort' does not exist on type 'F8'.",
      "a.ts(5,14): error TS2322: Type 'F8' is not assignable to type 'never'.",
    ],
  ],
  [
    "a base constructor that returns a tuple",
    {
      "a.ts": `declare const Base: new <P>() => [P, P];
export class F8 extends Base<F8["self"]> { self = this[0]; m() { return this.length } }
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,14): error TS2415: Class 'F8' incorrectly extends base class '[any, any]'.",
      "a.ts(2,44): error TS7022: 'self' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,51): error TS7053: Element implicitly has an 'any' type because expression of type '0' can't be used to index type 'F8'.",
      "a.ts(2,78): error TS2339: Property 'length' does not exist on type 'F8'.",
    ],
  ],
  [
    "a class that extends a class with a tuple base type",
    {
      "a.ts": `declare const f: F8;
export const first = f.self;
type Tup<P> = [P, P];
interface F8 extends Tup<D["x"]> {}
class F8 { self = 1 }
class D extends F8 { x = this[0]; m() { return this.length } }
declare const d: D;
export const q = d.length;
`,
    },
    [
      "a.ts(4,11): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(5,7): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(6,7): error TS2310: Type 'D' recursively references itself as a base type.",
      "a.ts(6,22): error TS7022: 'x' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(6,26): error TS7053: Element implicitly has an 'any' type because expression of type '0' can't be used to index type 'D'.",
      "a.ts(6,53): error TS2339: Property 'length' does not exist on type 'D'.",
      "a.ts(8,20): error TS2339: Property 'length' does not exist on type 'D'.",
    ],
  ],
  [
    "an interface with a computed name whose type comes from a method of the class",
    {
      "a.ts": `interface Base<T> { b: T }
interface G<T> extends Base<H["k"]> { g: 1; t: T }
declare const h0: H;
const key = h0.m();
interface H0 { [key]?: number; k: number }
interface H extends H0 {}
class H { k = 1; m() { return this.id(null! as G<this>).g } id<T>(x: T) { return x } }
export {};
`,
    },
    [],
  ],
  [
    "a type alias for a reference whose type arguments read the alias",
    {
      "a.ts": `interface F8<T, U> extends G<ReturnType<typeof g>> { t: T; u: U }
interface D extends Alias { d: 1 }
type Alias = F8<Alias["t"], ReturnType<typeof f>>;
interface G<P> { p: P }
declare function id<T>(x: T): T;
declare const a: Alias;
declare const d: D;
function g() { return id(d.d) }
function f() { return a.t }
`,
    },
    [
      "a.ts(1,11): error TS2310: Type 'F8<T, U>' recursively references itself as a base type.",
      "a.ts(2,11): error TS2310: Type 'D' recursively references itself as a base type.",
      "a.ts(3,14): error TS4109: Type arguments for 'F8' circularly reference themselves.",
      "a.ts(8,10): error TS7023: 'g' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
    ],
  ],
  [
    "a class expression without `strict`",
    {
      "a.ts": `class G<P> { p: P; q: string }
export const C = class F8 extends G<F8["self"]> {
  own = 1;
  self = this.own;
  m() {
    return this.q;
  }
};
`,
    },
    [
      "a.ts(2,24): error TS2739: Type 'F8' is missing the following properties from type 'G<any>': p, q",
      "a.ts(6,17): error TS2339: Property 'q' does not exist on type 'F8'.",
    ],
    { strict: false },
  ],
  [
    "a class expression without `noImplicitAny`",
    {
      "a.ts": `class G<P> { p!: P }
export const C = class F8 extends G<F8["self"]> { o = 1; self = this.o }
`,
    },
    ["a.ts(2,24): error TS2741: Property 'p' is missing in type 'F8' but required in type 'G<any>'."],
    { noImplicitAny: false },
  ],
  [
    "a `@ts-expect-error` above every error",
    {
      "a.ts": `class G<P> { p!: P }
// @ts-expect-error
export class F8 extends G<F8["self"]> {
  // @ts-expect-error
  self = this.p;
  m() {
    // @ts-expect-error
    return this.p;
  }
}
`,
    },
    [],
  ],
  [
    "a `@ts-expect-error` above every error of a property that tests `this`",
    {
      "a.ts": `class G<P> { }
// @ts-expect-error
export class F8 extends G<[F8["a"], F8["b"]]> {
  q = 1;
  // @ts-expect-error
  a = this.q;
  // @ts-expect-error
  b = this ? 1 : 2;
}
`,
    },
    [],
  ],
  [
    "a `@ts-expect-error` above every error, and `this` as an argument",
    {
      "a.ts": `class G<P> { p!: P }
function takeG(g: G<any>) { return 1 }
// @ts-expect-error
export class F8 extends G<F8["self"]> {
  // @ts-expect-error
  self = [this.self, takeG(this)];
  n() { return takeG(this) }
}
`,
    },
    [],
  ],
  [
    "a cycle through the classes of two other files",
    {
      "a.ts": `import { F8 } from "./b";
import { D } from "./c";
declare const f: F8;
export const first = f.self;
declare const d: D;
export const q = d.p;
`,
      "b.ts": `import { D } from "./c";
class G<P> { p!: P }
export class F8 extends G<D["x"]> { self = 1; constructor() { super() } }
`,
      "c.ts": `import { F8 } from "./b";
export class D extends F8 { x = this.p; m() { return this.p; } }
`,
    },
    [
      "b.ts(3,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "c.ts(2,14): error TS2310: Type 'D' recursively references itself as a base type.",
      "c.ts(2,14): error TS2739: Type 'D' is missing the following properties from type 'F8': self, p",
      "c.ts(2,29): error TS7022: 'x' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "c.ts(2,38): error TS2339: Property 'p' does not exist on type 'D'.",
      "c.ts(2,59): error TS2339: Property 'p' does not exist on type 'D'.",
    ],
  ],
  [
    "a cycle through two files that reads `super`",
    {
      "a.ts": `import "./b";
import { F8 } from "./b";
export class D extends F8 { x = super.g(); m() { return super.g(); } }
`,
      "b.ts": `import "./c";
import { D } from "./a";
export class G<P> { p!: P; g() { return 1 } }
export class F8 extends G<D["x"]> { self = 1; constructor() { super() } }
`,
      "c.ts": `import { F8 } from "./b";
import { D } from "./a";
export declare const f: F8;
export const first = f.self;
export declare const d: D;
export const q = d.p;
`,
    },
    [
      "a.ts(3,14): error TS2310: Type 'D' recursively references itself as a base type.",
      "a.ts(3,29): error TS7022: 'x' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(3,39): error TS2339: Property 'g' does not exist on type 'F8'.",
      "a.ts(3,63): error TS2339: Property 'g' does not exist on type 'F8'.",
      "b.ts(4,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "c.ts(6,20): error TS2339: Property 'p' does not exist on type 'D'.",
    ],
  ],
  [
    "a cycle through two files, read from a third file first",
    {
      "a.ts": `import "./b";
import { F8 } from "./c";
export class D extends F8 { x = this.p; m() { return this.p; } }
`,
      "b.ts": `import "./c";
import { F8 } from "./c";
import { D } from "./a";
export declare const f: F8;
export const first = f.self;
export declare const d: D;
export const q = d.p;
`,
      "c.ts": `import { D } from "./a";
export class G<P> { p!: P }
export class F8 extends G<D["x"]> { self = 1; constructor() { super() } }
`,
    },
    [
      "a.ts(3,14): error TS2310: Type 'D' recursively references itself as a base type.",
      "a.ts(3,14): error TS2739: Type 'D' is missing the following properties from type 'F8': self, p",
      "a.ts(3,29): error TS7022: 'x' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(3,38): error TS2339: Property 'p' does not exist on type 'D'.",
      "a.ts(3,59): error TS2339: Property 'p' does not exist on type 'D'.",
      "c.ts(3,14): error TS2310: Type 'F8' recursively references itself as a base type.",
    ],
  ],
  [
    "a base class whose index signature reads a property of the class that extends it",
    {
      "a.ts": `class Base { [x: string]: D["key"]; }
export class D extends Base { key = 1; m() { return this.anything; } }
`,
    },
    [],
  ],
  [
    "reads through the declared type, `this`, a derived class and a type parameter below such a base class",
    {
      "a.ts": `class Base { [x: string]: D["key"]; }
class D extends Base { key = 1; m() { return this.anything; } }
class E extends D { n() { return this.anything; } }
declare const d: D;
export const q: never = d.anything;
declare const e: E;
export const r: never = e.anything;
export function f<T extends D>(t: T): never { return t.anything; }
declare const b: Base;
export const s: never = b.anything;
`,
    },
    [
      "a.ts(3,21): error TS2411: Property 'n' of type '() => number' is not assignable to 'string' index type 'number'.",
      "a.ts(5,14): error TS2322: Type 'any' is not assignable to type 'never'.",
      "a.ts(5,27): error TS2339: Property 'anything' does not exist on type 'D'.",
      "a.ts(7,14): error TS2322: Type 'number' is not assignable to type 'never'.",
      "a.ts(8,47): error TS2322: Type 'number' is not assignable to type 'never'.",
      "a.ts(10,14): error TS2322: Type 'number' is not assignable to type 'never'.",
    ],
  ],
  [
    "`this` in a base class whose index signature reads a property of the class that extends it",
    {
      "a.ts": `class Base { [x: string]: D["key"]; n() { return this.anything; } }
class D extends Base { key = 1; m() { return this.anything; } }
declare const d: D;
export const q: never = d.anything;
declare const b: Base;
export const r: never = b.anything;
`,
    },
    [
      "a.ts(1,37): error TS2411: Property 'n' of type '() => number' is not assignable to 'string' index type 'number'.",
      "a.ts(4,14): error TS2322: Type 'any' is not assignable to type 'never'.",
      "a.ts(4,27): error TS2339: Property 'anything' does not exist on type 'D'.",
      "a.ts(6,14): error TS2322: Type 'number' is not assignable to type 'never'.",
    ],
  ],
  [
    "`super` in a class below a base class whose index signature reads a property of the class",
    {
      "a.ts": `class Base { [x: string]: D["key"]; }
class D extends Base { key = 1; m() { return super.anything; } }
declare const d: D;
export const q: never = d.anything;
`,
    },
    [
      "a.ts(4,14): error TS2322: Type 'any' is not assignable to type 'never'.",
      "a.ts(4,27): error TS2339: Property 'anything' does not exist on type 'D'.",
    ],
  ],
  [
    "a generic class of which one reference is read by the index signature of its base class",
    {
      "a.ts": `class Base { [x: string]: D<string>["key"]; }
class D<T> extends Base { key = 1; t!: T; m() { return this.anything; } }
declare const d: D<string>;
export const q: never = d.anything;
declare const e: D<number>;
export const r: never = e.anything;
`,
    },
    [
      "a.ts(2,36): error TS2411: Property 't' of type 'T' is not assignable to 'string' index type 'number'.",
      "a.ts(2,43): error TS2411: Property 'm' of type '() => number' is not assignable to 'string' index type 'number'.",
      "a.ts(4,14): error TS2322: Type 'any' is not assignable to type 'never'.",
      "a.ts(4,27): error TS2339: Property 'anything' does not exist on type 'D<string>'.",
      "a.ts(6,14): error TS2322: Type 'number' is not assignable to type 'never'.",
    ],
  ],
  [
    "a base interface whose index signature reads a property of the interface that extends it",
    {
      "a.ts": `interface Base { [x: string]: D["key"]; }
interface D extends Base { key: number; m(): this }
declare const d: D;
export const q: never = d.anything;
export function f<T extends D>(t: T): never { return t.anything; }
class K implements D { [x: string]: any; key = 1; m() { return this; } }
`,
    },
    [
      "a.ts(4,14): error TS2322: Type 'any' is not assignable to type 'never'.",
      "a.ts(4,27): error TS2339: Property 'anything' does not exist on type 'D'.",
      "a.ts(5,47): error TS2322: Type 'number' is not assignable to type 'never'.",
    ],
  ],
  [
    "a base class whose computed member name reads a property of the class that extends it",
    {
      "a.ts": `declare const k: unique symbol;
declare const d: D;
declare const b0: Base;
export const first = b0.b;
class Base { b = 1; [k] = 1; [d.key] = 2 }
class D extends Base { declare key: "z"; m() { return [this.b, this[k], this.z]; } }
export const q = [d.b, d[k], d.z];
`,
    },
    [
      "a.ts(5,33): error TS2729: Property 'key' is used before its initialization.",
      "a.ts(7,24): error TS7053: Element implicitly has an 'any' type because expression of type 'unique symbol' can't be used to index type 'D'.",
      "a.ts(7,32): error TS2339: Property 'z' does not exist on type 'D'.",
    ],
  ],
  [
    "`super` in a class below a base class whose computed method name reads a property of the class",
    {
      "a.ts": `declare const k: unique symbol;
declare const d: D;
declare const b0: Base;
export const first = b0.b;
class Base { b = 1; [k]() { return 1; } [d.key]() { return 2; } }
class D extends Base { declare key: "z"; m() { return [super[k](), super.z(), this.z()]; } }
export const q = [d.b, d.z()];
`,
    },
    ["a.ts(7,26): error TS2339: Property 'z' does not exist on type 'D'."],
  ],
  [
    "an interface that reaches such a base class through an intersection",
    {
      "a.ts": `interface Other { o: 1 }
class Base { [x: string]: D["key"] }
type BO = Base & Other;
interface Mid extends BO {}
interface D extends Mid { key: number }
export function f<T extends D>(t: T): never { return t.anything }
`,
    },
    ["a.ts(6,47): error TS2322: Type 'number' is not assignable to type 'never'."],
  ],
  [
    "a property whose initializer tests `this & string`",
    {
      "a.ts": `class G<P> { }
export class F8 extends G<[F8["a"], F8["b"]]> { q = 1; a = this.q; b = (this as this & string) ? 1 : 2 }
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,56): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  ],
  [
    "an async method that returns `this & string`",
    {
      "a.ts": `class G<P> { }
export class F8 extends G<[F8["a"], F8["b"]]> { q = 1; a = this.q; b = this.load(); async load() { return this as this & string } }
`,
    },
    [
      "a.ts(2,14): error TS2310: Type 'F8' recursively references itself as a base type.",
      "a.ts(2,56): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  ],
  [
    "a class two levels below such a base class, read again by the class in between",
    {
      "a.ts": `class Root { [x: string]: D["key"] }
class Base extends Root { [y: number]: keyof D }
class D extends Base { key = 1; m() { return this.anything } }
export {};
`,
    },
    ["a.ts(2,27): error TS2413: 'number' index type 'keyof D' is not assignable to 'string' index type 'number'."],
  ],
  [
    "interfaces of that form",
    {
      "a.ts": `interface Root { [x: string]: D["key"] }
interface Base extends Root { [y: number]: keyof D }
interface D extends Base { key: number; m(): this }
declare const d: D;
export const q: never = d.anything;
export function f<T extends D>(t: T): never { return t.anything }
`,
    },
    [
      "a.ts(2,11): error TS2430: Interface 'Base' incorrectly extends interface 'Root'.",
      "a.ts(5,14): error TS2322: Type 'any' is not assignable to type 'never'.",
      "a.ts(5,27): error TS2339: Property 'anything' does not exist on type 'D'.",
      "a.ts(6,47): error TS2322: Type 'any' is not assignable to type 'never'.",
      "a.ts(6,56): error TS2339: Property 'anything' does not exist on type 'T'.",
    ],
  ],
  [
    "generic interfaces of that form",
    {
      "a.ts": `interface Root { [x: string]: D<string>["key"] }
interface Base extends Root { [y: number]: keyof D<string> }
interface D<T> extends Base { key: number; t: T; m(): this }
declare const d: D<string>;
export const q: never = d.anything;
declare const e: D<number>;
export const r: never = e.anything;
export function f<T extends D<boolean>>(t: T): never { return t.anything }
`,
    },
    [
      "a.ts(2,11): error TS2430: Interface 'Base' incorrectly extends interface 'Root'.",
      "a.ts(5,14): error TS2322: Type 'any' is not assignable to type 'never'.",
      "a.ts(5,27): error TS2339: Property 'anything' does not exist on type 'D<string>'.",
      "a.ts(7,14): error TS2322: Type 'any' is not assignable to type 'never'.",
      "a.ts(7,27): error TS2339: Property 'anything' does not exist on type 'D<number>'.",
      "a.ts(8,56): error TS2322: Type 'any' is not assignable to type 'never'.",
      "a.ts(8,65): error TS2339: Property 'anything' does not exist on type 'T'.",
    ],
  ],
])("%s", async (_, files, errors, options = {}) => {
  using dir = tempDir("check-base-types-in-cycles-through-this", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options } }),
  });
  // The check of another file can be the first to resolve the base types.
  for (const threads of ["--threads=1", "--threads=8"]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", threads];
    const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const told = (stdout + stderr).match(/^\S+\(\d+,\d+\): error .*$/gm) ?? [];
    expect({ threads, errors: told, exitCode }).toEqual({ threads, errors, exitCode: errors.length ? 1 : 0 });
  }
});
