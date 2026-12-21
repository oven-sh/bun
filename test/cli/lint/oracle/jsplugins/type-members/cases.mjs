// Inputs for the test of what a rule reads from a type: a file with the types whose members differ.
export const linted = ["members.ts"];
export const cases = {
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "esnext", "types": [], "noEmit": true } }
`,
  "members.ts": `declare function it(...values: unknown[]): void;
declare function same(...values: unknown[]): void;
type Alias = string | number;
type __Alias = { a: 1 } | { b: 2 };
type Both = { a: 1 } & { b: 2 };
type Generic<T> = T | T[];
interface Shape { a: 1 }
interface __Shape { a: 1 }
class Store<T> { held!: T; static create(): Store<number> { return new Store(); } }
class __Store {}
class Private { #secret() {} method() { it(this.#secret, this); } }
enum Color { Red, Green = "g" }
enum One { Only }
declare const alias: Alias;
declare const alias2: Alias;
declare const underscored: __Alias;
declare const both: Both;
declare const generic: Generic<boolean>;
declare const shape: Shape;
declare const shape2: Shape;
declare const __shape: __Shape;
declare const color: Color;
declare const maybe: Shape | undefined;
declare const list: string[];
declare const readonlyList: readonly number[];
declare const listOfLists: Array<Array<string>>;
declare const pair: [string, number];
declare const readonlyPair: readonly [a: string, b?: number];
declare const iterable: Iterable<string>;
declare const map: Map<string, number>;
declare const set: ReadonlySet<string>;
declare const promise: Promise<Shape | undefined>;
declare const template: \`a\${string}\`;
declare const key: keyof Shape;
declare const big: 10n | -20n;
declare const huge: 1e999;
declare const text: "a\\u0000b" | "\\ud83d" | 'quote"d';
declare const numbers: 0 | -1.5 | 1e21;
declare const bool: boolean;
declare const truth: true;
declare const nothing: null;
declare const absent: undefined;
declare const anything: any;
declare const whatever: unknown;
declare const impossible: never;
declare const empty: void;
declare const sym: symbol;
declare const unique: unique symbol;
declare const obj: object;
declare const unresolved: Missing;
declare const unresolved2: Missing2;
declare function load(): Shape | undefined;
declare function load(from: string): Alias;
declare function make(): () => Store<string>;
declare function returnsVoid(): void;
declare function returnsSelf<T>(value: T): T;
declare const emptyLiteral: {};
const instantiated = returnsSelf<string>;
declare const construct: { new (): Store<number>; new (a: string): __Store; (): Color };
declare const arrow: () => Promise<void>;
function typed<T extends Shape, K extends keyof T>(t: T, k: K) { it(t, k, t[k]); }
it(alias, underscored, both, generic, shape, __shape, color, maybe);
it(list, readonlyList, listOfLists, pair, readonlyPair, iterable, map, set, promise, template, key);
it(big, huge, text, numbers, bool, truth, nothing, absent, anything, whatever, impossible, empty, sym, unique, obj);
it(load, make, returnsVoid, returnsSelf, construct, arrow, typed, it);
it(Store, new Store<string>(), Store.create(), __Store, new __Store(), Color, Color.Red, Color.Green, One, One.Only);
it({ a: 1 }, () => 1, class {}, function named() {}, [1, "a"], [1, "a"] as const, \`t\`, 1 + 1, "a" + 1, -1, 1n);
it(missing, alias.nope, new Missing(), unresolved);
it(emptyLiteral, instantiated, [][Symbol.iterator], Symbol.iterator);
same(alias, alias2, underscored, 1, 1, "a", "a", shape, shape2, maybe);
same(list, [""], readonlyList, new Store<string>(), new Store<string>(), new Store<number>(), Store.create());
same(load, load, make, make(), arrow, () => 1, () => 1);
same({ a: 1 }, { a: 1 }, true, truth, bool, undefined, absent, null, nothing);
same(missing, alias.nope, unresolved, unresolved2);
`,
};
