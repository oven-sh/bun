// A statement that begins with `await` ends the class or interface that it stands in.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

// The errors are those of TypeScript 7.1. TypeScript 7.0.2 prints the same, except for an exported class in a block or
// in a namespace: 7.0.2 enters the await context for the members of such a class, and 7.1 doesn't.
test.concurrent.each<[string, string, string[]]>([
  [
    "a statement in a class",
    `declare const f: any;
class C {
  one() {}
  await f(1, async () => {});
  two() {}
}
export {};
`,
    ["(4,3) TS1068", "(5,9) TS1005", "(6,1) TS1128"],
  ],
  [
    "an operand that is not a name, in a class",
    `declare const f: any;
class C {
  one() {}
  await (f);
  two() {}
}
export {};
`,
    ["(4,3) TS7010", "(4,10) TS7006", "(5,3) TS2389"],
  ],
  [
    "in an interface",
    `declare const f: any;
interface I {
  one: 1;
  await f(1);
  two: 2;
}
export {};
`,
    ["(4,3) TS1131", "(6,1) TS1128"],
  ],
  [
    "in front of an error",
    `declare const f: any;
await f(new Array<const number>(1)) g;
export {};
`,
    ["(2,19) TS1109", "(2,31) TS1005", "(2,35) TS1005"],
  ],
  [
    "a base class",
    `declare const f: any;
class C extends Object await f {}
export {};
`,
    ["(2,24) TS1005"],
  ],
  [
    "in the default of a parameter, in a script",
    `var foo = async (a = await => await): Promise<void> => {
}
`,
    ["(1,37) TS1005", "(1,46) TS1005", "(1,53) TS1109"],
  ],
  [
    "a statement in a class, in a script",
    `declare const f: any;
class C {
  one() {}
  await f(1, async () => {});
  two() {}
}
`,
    ["(4,3) TS1068", "(5,9) TS1005", "(6,1) TS1128"],
  ],
  [
    "in an arrow function behind an unfinished method, in a script",
    `class C { async m() a = await => await { } }
`,
    ["(1,21) TS1144", "(1,40) TS1005", "(1,44) TS1128"],
  ],
  [
    "a property in front of an export",
    `export {};
([({ .await ] 1)) export function f() {}
`,
    ["(2,6) TS1003", "(2,13) TS1005", "(2,15) TS1005", "(2,16) TS1005", "(2,17) TS1128"],
  ],
  [
    "behind an arrow function without an arrow",
    `export {};
([() {] = ([await
`,
    ["(2,6) TS1005", "(2,7) TS1128", "(2,18) TS1109", "(3,1) TS1005"],
  ],
  [
    "behind an unfinished export",
    `export {({ {} q = await
`,
    ["(1,9) TS1003", "(1,12) TS1136", "(1,24) TS1109"],
  ],
  [
    "in an unfinished object literal",
    `export {};
([({() {(await
`,
    ["(2,5) TS1136", "(2,8) TS1005", "(2,9) TS1136", "(2,15) TS1109", "(3,1) TS1005"],
  ],
  [
    "in a class in front of an unfinished object literal",
    `export {};
do { class C { p = await } } while = ({() {
`,
    ["(2,36) TS1005", "(2,40) TS1136", "(2,41) TS1136", "(2,43) TS1136", "(3,1) TS1005"],
  ],
  [
    "in the type parameters of an arrow function",
    `export {};
const q = <T, await>(x: T) => x;
`,
    ["(2,13) TS1005", "(2,20) TS1005", "(2,21) TS1134", "(2,26) TS1005", "(2,28) TS1005"],
  ],
  [
    "in the type parameters of an arrow function that is a statement",
    `export {};
<T, await>(x: T) => x;
`,
    ["(2,5) TS1139"],
  ],
  [
    "in the type parameters of two arguments",
    `export {};
f(<T, await>(x: T) => x, <U, await>(y: U) => y);
let t = 1;
`,
    ["(2,5) TS1005", "(2,12) TS1109", "(2,15) TS1005", "(2,20) TS1005", "(2,30) TS1139", "(2,47) TS1005"],
  ],
  [
    "in the type parameters of an exported arrow function",
    `export {};
export default <T, await>(x: T) => x;
`,
    ["(2,18) TS1005", "(2,25) TS1109", "(2,28) TS1005", "(2,30) TS1434", "(2,31) TS1128", "(2,33) TS1128"],
  ],
  [
    "in the type parameters of an async arrow function",
    `export {};
const q = { m: async <await, await>(x) => 1, [await]: 1 };
`,
    ["(2,28) TS1109", "(2,35) TS1005", "(2,40) TS1005", "(2,52) TS1109", "(2,53) TS1005", "(2,57) TS1109"],
  ],
  [
    "in front of an unfinished type assertion",
    `export {};
a ? { m: await } : <T[ =>
`,
    ["(2,16) TS1109", "(2,24) TS1005", "(2,26) TS1109"],
  ],
  [
    "in an unfinished comparison",
    `export {};
T = { m: await] < await,
`,
    ["(2,15) TS1109", "(2,17) TS1136", "(2,24) TS1005", "(3,1) TS1005"],
  ],
  [
    "in an unfinished list of variables",
    `const b = await] {+[await; export {
`,
    ["(1,16) TS1109", "(1,19) TS1180", "(1,26) TS1109", "(1,28) TS1137", "(2,1) TS1005"],
  ],
  [
    "behind an unfinished property",
    `export {};
return { a = await: <await,
`,
    ["(2,19) TS1109", "(2,21) TS1136", "(2,27) TS1005", "(3,1) TS1005"],
  ],
  [
    "in type parameters behind a default",
    `export {};
a ? <T = T, await>(x): T[] => [f(await)] : 1;
`,
    ["(2,13) TS1139"],
  ],
  [
    "in front of statements that the reparse leaves alone",
    `export {};
const q = (await), w = [<T><b>() => { return <T>1; }];
`,
    ["(2,17) TS1109", "(2,32) TS1109", "(2,34) TS1005", "(2,53) TS1128"],
  ],
  [
    "in an export assignment",
    `export {};
export default <await>() => await;
let a = 1;
`,
    ["(2,24) TS1109", "(2,26) TS1005", "(2,34) TS1109"],
  ],
  [
    "in front of tokens that no statement starts with",
    `export {};
a;){await{}}
case 2;
`,
    ["(2,3) TS1128"],
  ],
  [
    "in front of closing braces",
    `export {};
(await); } } a;
b +;
`,
    ["(2,7) TS1109", "(3,4) TS1109"],
  ],
  [
    "in a block in front of a closing brace",
    `export {};
if (a) { (await) } }
case 2;
b;
`,
    ["(2,16) TS1109"],
  ],
  [
    "as an operator in front of a closing brace",
    `export {};
f(await 1); } a;
`,
    ["(2,13) TS1128"],
  ],
  [
    "in an arrow function without an arrow",
    `export {};
n() { (...await, b) await }
`,
    ["(2,21) TS1005", "(2,27) TS1109"],
  ],
  [
    "behind a conditional arrow function without an arrow",
    `export {};
throw a ? (): number await () : 1;
`,
    ["(2,22) TS1005", "(2,29) TS1109", "(2,31) TS1005"],
  ],
  [
    "as a label",
    `export {};
n() { break await; }
`,
    ["(2,13) TS1003", "(2,18) TS1109"],
  ],
  [
    "in a qualified name",
    `export {};
f(await) n() { f<x.await>(1); }
;(await)
`,
    ["(2,8) TS1109", "(2,10) TS1005", "(3,8) TS1109"],
  ],
  [
    "as the name of a class, which isn't reparsed",
    `export {};
f(await) n() { class await {} }
;(await)
`,
    ["(2,8) TS1109", "(2,10) TS1005", "(2,14) TS1005", "(3,8) TS1109"],
  ],
  [
    "as the name of an enum, which isn't reparsed",
    `export {};
f(await) n() { enum await {} }
;(await)
`,
    ["(2,8) TS1109", "(2,10) TS1005", "(2,14) TS1005", "(3,8) TS1109"],
  ],
  [
    "in a namespace, which isn't reparsed",
    `export {};
n() { namespace A { await } }
`,
    ["(2,5) TS1005"],
  ],
  [
    "in a nested export assignment, which isn't reparsed",
    `export {};
n() { export default () => await; }
`,
    ["(2,5) TS1005"],
  ],
  [
    "in the name of a method of an exported class",
    `declare const f: any;
export class C {
  [await (f)]() {}
}
export const n: string = 1;
`,
    ["(5,14) TS2322"],
  ],
  [
    "in the name of a property of an exported class",
    `declare const f: any;
export class C {
  [(await (typeof f))] = 1;
}
`,
    ["(3,3) TS1166"],
  ],
  [
    "in the name of a property of a default export",
    `declare const f: any;
export default class {
  [(await (typeof f))] = 1;
}
`,
    ["(3,3) TS1166"],
  ],
  [
    "in the name of a property of a misplaced default export",
    `declare const f: any;
if (f) {
  export default class { [(await (typeof f))] = 1; }
}
`,
    ["(3,3) TS1184", "(3,26) TS1166", "(3,28) TS2311"],
  ],
  [
    "in the name of a property of a class that isn't exported",
    `declare const f: any;
class C {
  [(await (typeof f))] = 1;
}
export {};
`,
    ["(3,3) TS1166", "(3,5) TS1262", "(3,5) TS2311"],
  ],
  [
    "as a type in an exported ambient class, which isn't reparsed",
    `declare const f: any;
f() export declare class A { a: await; }
f() await;
`,
    ["(2,5) TS1005", "(3,10) TS1109"],
  ],
  [
    "as a type in a declared class, which isn't reparsed",
    `export {};
f() declare class A { a: await; }
f() await;
`,
    ["(2,5) TS1005", "(3,10) TS1109"],
  ],
  [
    "in the default of a parameter of an exported class, which is reparsed",
    `export {};
f() export class A { m(z = f(await)) {} }
f() await;
`,
    ["(3,10) TS1109"],
  ],
  [
    "behind a static block of an exported class, which is reparsed",
    `export {};
f() export class A { static { x; } static a = await; }
f() await;
`,
    ["(3,10) TS1109"],
  ],
  [
    "as a type in an exported ambient class behind a reparsed statement",
    `declare const f: any;
(await); export declare class A { a: await; } } } let z = 1;
`,
    ["(2,7) TS1109", "(2,47) TS1128", "(2,49) TS1128"],
  ],
  [
    "a namespace between two statements that are reparsed",
    `export {};
await
a;
namespace A { await }
(await);
`,
    ["(4,21) TS1109", "(5,7) TS1109"],
  ],
  [
    "a namespace behind a statement whose reparse reads the next one",
    `export {};
await
a;
namespace A { await }
`,
    ["(4,21) TS1109"],
  ],
  [
    "an enum and a namespace between two statements that are reparsed",
    `export {};
await
a;
enum E { a = await }
namespace C { await }
(await);
`,
    ["(5,21) TS1109", "(6,7) TS1109"],
  ],
  [
    "a computed name between two statements that are reparsed",
    `await
a;
class A { [await] = 1 }
(await);
}
export {};
`,
    ["(3,17) TS1109", "(4,7) TS1109"],
  ],
  [
    "an exported class of a namespace",
    `export {};
namespace A { export class B { [await] = 1 } }
`,
    ["(2,33) TS2304"],
  ],
  [
    "an import alias behind a reparsed statement",
    `export {};
await
a;
import q = await.b;
(await);
`,
    ["(4,12) TS1003", "(4,17) TS1109", "(5,7) TS1109"],
  ],
  [
    "an import alias named await behind a reparsed statement",
    `export {};
await
a;
import await = require('./b');
(await);
`,
    ["(4,14) TS1109", "(5,7) TS1109"],
  ],
  [
    "the name of a global behind a reparsed statement",
    `export {};
await
a;
export as namespace await;
(await);
`,
    ["(4,21) TS1003", "(4,26) TS1109", "(5,7) TS1109"],
  ],
  [
    "an import of a name await behind a reparsed statement",
    `export {};
await
a;
import { await } from './b';
(await);
`,
    ["(4,10) TS1003", "(5,7) TS1109"],
  ],
  [
    "a default import of await behind a reparsed statement",
    `export {};
await
a;
import await from './b';
`,
    ["(4,19) TS1005"],
  ],
  [
    "a namespace import of await behind a reparsed statement",
    `export {};
await
a;
import * as await from './b';
n() { x }
(await);
let q = ;
`,
    ["(4,13) TS1003", "(4,24) TS1005", "(5,5) TS1005", "(6,7) TS1109", "(7,9) TS1109"],
  ],
  [
    "an import attribute",
    `import q from './b' with { await: 'json' };
`,
    ["(1,15) TS2307", "(1,28) TS1262"],
  ],
  [
    "a declared module behind a reparsed statement",
    `export {};
await
a;
declare module 'm' { import q = await.b; }
`,
    ["(4,33) TS1003", "(4,38) TS1109"],
  ],
  [
    "a decorator without a declaration, in statements that are parsed again",
    "`${//\nawait[}`b``await(import{/\n@await",
    ["(2,7) TS1137", "(2,18) TS1135", "(2,25) TS1003", "(3,2) TS1109", "(3,7) TS1146", "(3,7) TS1160"],
  ],
  // `parseClassDeclarationOrExpression` reads the modifiers behind the decorator of a class expression as it reads
  // those of a declaration. After `export`, the rest of a class that isn't in a block is in the await context.
  [
    "a class expression with an export modifier",
    `declare const f: any;
export {};
const c = @f export class { [await] = 1 };
`,
    ["(3,35) TS1109"],
  ],
  [
    "such a class in a script",
    `declare const f: any;
var notAModule;
const c = @f export class { [await] = 1 };
`,
    ["(3,35) TS1109"],
  ],
  [
    "such a class in a file that isn't checked",
    `// @ts-nocheck
declare const f: any;
export {};
const c = @f export class { [await] = 1 };
`,
    ["(4,35) TS1109"],
  ],
  [
    "such a class as the default of a parameter",
    `declare const f: any;
export {};
function g(c = @f export class { [await] = 1 }) {}
`,
    ["(3,40) TS1109"],
  ],
  [
    "such a class as the value of a property",
    `declare const f: any;
export {};
class Q { x = @f export class { [await] = 1 }; }
`,
    ["(3,39) TS1109"],
  ],
  [
    "such a class in the body of a function",
    `declare const f: any;
export {};
function g() { const c = @f export class extends (await (f)) {}; }
`,
    ["(3,29) TS1184", "(3,51) TS2311"],
  ],
  // The test of a `case` isn't in the clause's list of statements.
  [
    "such a class in the test of a case, in a script",
    `declare const f: any;
var notAModule;
switch (0) { case (@f export class { [await f] = 1 }, 0): break; }
`,
    ["(3,20) TS2695", "(3,23) TS1184", "(3,38) TS1166"],
  ],
  // The default of the type parameter is in front of the await context. In a module its `await` gets the statement
  // parsed again, and then nothing in the parameter is in the await context.
  [
    "such a class with an await in front of its heritage clauses, in a script",
    `declare const f: any;
var notAModule;
function g(c = @f export class K<T = typeof await> { [await f] = 1 }) {}
`,
    ["(3,19) TS1184", "(3,45) TS2304", "(3,54) TS1166", "(3,55) TS2524"],
  ],
  [
    "such a class with an await in front of its heritage clauses, in a module",
    `declare const f: any;
export {};
function g(c = @f export class K<T = typeof await> { [await f] = 1 }) {}
`,
    ["(3,19) TS1184", "(3,45) TS2304", "(3,54) TS1166", "(3,55) TS1308", "(3,55) TS2524"],
  ],
  // The statement with the class isn't parsed again for the `await` of another statement.
  [
    "such a class in front of a statement that is parsed again",
    `declare const f: any;
export {};
function g(c = @f export class { [await f] = 1 }) {}
const y = await (f);
`,
    ["(3,19) TS1184", "(3,34) TS1166", "(3,35) TS2524"],
  ],
  [
    "such a class between two statements that are parsed again",
    `declare const f: any;
export {};
const x = await (f);
function g(c = @f export class { [await f] = 1 }) {}
const y = await (f);
`,
    ["(4,19) TS1184", "(4,34) TS1166", "(4,35) TS2524"],
  ],
  [
    "such a class in a clause of a switch, in a script",
    `declare const f: any;
var notAModule;
switch (0) { case 0: const c = @f export class extends (await (f)) {}; }
`,
    ["(3,35) TS1184", "(3,57) TS2311"],
  ],
  // After `declare`, an `await` in the class doesn't get the statement parsed again.
  [
    "a class expression with a declare modifier",
    `declare const f: any;
export {};
const c = @f declare class extends (await) {};
`,
    ["(3,14) TS1184", "(3,37) TS1262", "(3,37) TS2304"],
  ],
  [
    "a class expression with both modifiers",
    `declare const f: any;
export {};
const c = @f export declare class { [await] = 1 };
const d = @f declare export class { [await] = 1 };
`,
    ["(3,43) TS1109", "(4,43) TS1109"],
  ],
  // A class declaration has the same two rules. The parser that doesn't recover leaves its `await` to the other one.
  [
    "a declared class with an await in its heritage clause",
    `declare const f: any;
export {};
declare class C extends (await (f)) {}
`,
    ["(3,26) TS2311"],
  ],
  [
    "such a declared class in front of a statement that is parsed again",
    `declare const f: any;
export {};
declare class C extends (await (f)) {}
const y = await (f);
`,
    ["(3,26) TS2311"],
  ],
  [
    "a declared class with an await in the decorator of a member, in front of a type error",
    `declare const f: any;
export {};
declare abstract class C { @(await (f)) x: number }
const x: string = 1;
`,
    ["(3,30) TS2311", "(4,7) TS2322"],
  ],
  [
    "an exported class where a declaration can't stand, in a script",
    `declare const f: any;
if (1) export class C extends (await (f)) {}
`,
    ["(2,8) TS1184", "(2,21) TS1156"],
  ],
  [
    "an exported class behind a label, in a script",
    `declare const f: any;
var notAModule;
x: export class C extends (await (f)) {}
`,
    ["(3,1) TS1344", "(3,4) TS1184"],
  ],
])("%s", async (_, program, errors) => {
  using dir = tempDir("check-awaits-in-unfinished-lists", { "tsconfig.json": tsconfig, "main.ts": program });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^main\.ts(\(\d+,\d+\)): error (TS\d+)/gm);
  expect({ told: [...told].map(([, at, code]) => `${at} ${code}`), exitCode }).toEqual({ told: errors, exitCode: 1 });
});

const globals = `declare function async<A, B>(x?: unknown): (y?: unknown) => void;
interface T {}
interface await {}
`;

test.concurrent.each([
  "const e = async<T, await>;",
  "const e = async<T, await>()();",
  "const e = async<T, await> || 1;",
  "const e = { m: async<T, await> };",
  "let await = 1;\nconst e = async<T, await>;",
  "const e = async<T[], await>;",
  "async<T, await>(1);",
])("a script names a type await: %j", async program => {
  using dir = tempDir("check-await-in-type-arguments", {
    "tsconfig.json": tsconfig,
    "globals.d.ts": globals,
    "main.ts": program + "\n",
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect({ told: (stdout + stderr).match(/error TS\d+/g), exitCode }).toEqual({ told: null, exitCode: 0 });
});
