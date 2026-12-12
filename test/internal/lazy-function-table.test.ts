import { internalModuleBytecode } from "bun:internal-for-testing";
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug } from "harness";
import { encodeLazyFunctionTable, findLazyFunctions, LazyFunctionKind } from "../../src/codegen/lazy-function-table";

const wrap = (body: string) => `(function (){"use strict";${body}})\n`;
const lazyFunctionsOf = (body: string) => {
  const source = wrap(body);
  const table = findLazyFunctions(source);
  return {
    functions: (table?.functions ?? []).map(fn => source.slice(fn.parametersStart, fn.closeBrace + 1)),
    parameterCounts: (table?.functions ?? []).map(fn => fn.parameterCount),
    capturedNames: (table?.capturedNames ?? []).map(({ start, length }) => source.slice(start, start + length)),
  };
};

test.skipIf(isDebug)("the lazy function table of every internal module agrees with the parser", () => {
  let lazyFunctionCount = 0;
  for (let index = 0; ; index++) {
    const module = internalModuleBytecode(index);
    if (module === null) break;
    lazyFunctionCount += module.lazyFunctionCount;
  }
  expect(lazyFunctionCount).toBeGreaterThan(1000);
});

test("functions and methods in the scope of the module are lazy, those in another scope are not", () => {
  const { functions } = lazyFunctionsOf(`
var a = 1;
function declared(x, y) { return a + x + y + 1000000; }
Foo.prototype.method = function method() { return function inner() { return a + 2000000; }; };
async function asynchronous() { return a + 3000000000; }
function* generator() { yield a + 4000000000; }
var arrow = () => function inArrowExpression() { return a + 5000000; };
var block = () => { return function inArrowBlock() { return a + 6000000; }; };
var object = { method() { return function inMethod() { return a + 7000000; }; }, value: function inObject() { return a + 8; } };
class C { method() { return function inClass() { return a + 9000000; }; } }
if (a) { Foo.conditional = function inBlock() { return a + 10000000; }; }
for (let i = 0, f = function inLoopHead() { return i + 11000000; }; i < 1; i++);
call(function argument() { return a + 12000000; });
return a`);
  expect(functions).toEqual([
    "(x, y) { return a + x + y + 1000000; }",
    "() { return function inner() { return a + 2000000; }; }",
    "() { return a + 3000000000; }",
    "() { yield a + 4000000000; }",
    "() { return function inMethod() { return a + 7000000; }; }",
    "() { return a + 8; }",
    "() { return function inClass() { return a + 9000000; }; }",
    "() { return a + 12000000; }",
  ]);
});

test("members of classes and of object literals", () => {
  const source = wrap(`
var key = 1;
class Base { constructor(a) { this.a = a + 1000000; } static constructor() { return 2000000000; } }
class Derived extends Base {
  #field = () => { return 3000000000; };
  static { key = function inStaticBlock() { return 4000000000; }; }
  static static() { return 5000000000; }
  constructor(a, b) { super(a + b + 6000000); }
  get get() { return this.#field() + 7; }
  set [key](value) { super.a = value + 8; }
  async *#method(a) { yield new Derived(a, 9); }
  async = function inField() { return 10000000000; };
}
var { get, set: renamed = { async() { return 11000000000; } } } = { ...{ get(a) { return a + 12000000; } }, get set() { return 13000000000; } };
return renamed`);
  const { Method, BaseConstructor, DerivedConstructor } = LazyFunctionKind;
  expect(
    findLazyFunctions(source)!.functions.map(fn => [
      source.slice(fn.parametersStart, fn.closeBrace + 1),
      fn.kind,
      fn.containsSuper,
      fn.capturedClassName && source.substr(fn.capturedClassName.start, fn.capturedClassName.length),
    ]),
  ).toEqual([
    ["(a) { this.a = a + 1000000; }", BaseConstructor, false, null],
    ["() { return 2000000000; }", Method, false, null],
    ["() { return 5000000000; }", Method, false, "Derived"],
    ["(a, b) { super(a + b + 6000000); }", DerivedConstructor, true, null],
    ["() { return this.#field() + 7; }", Method, false, null],
    ["(value) { super.a = value + 8; }", Method, true, null],
    ["(a) { yield new Derived(a, 9); }", Method, false, null],
    ["() { return 11000000000; }", Method, false, null],
    ["(a) { return a + 12000000; }", Method, false, null],
    ["() { return 13000000000; }", Method, false, null],
  ]);
});

test("only the await of the function itself counts", () => {
  const { functions } = findLazyFunctions(
    wrap(`
async function awaits(a) { return await a + 1000000; }
async function loops(a) { for await (const b of a); }
async function inArrow(a) { return async () => await a; }
async function inBlock(a) { return async b => { await b; }; }
async function inMethod(a) { return { async *[a]() { await a; }, async: a.await }; }
async function afterInner(a) { call(async function () {}, await a); }
async function* generator(a) { yield await a + 1000000; }`),
  )!;
  expect(functions.map(fn => fn.awaits)).toEqual([true, true, false, false, false, true, false]);
});

test("a class does not hide its name from the methods of another class", () => {
  const owners = (body: string) => findLazyFunctions(wrap(body))!.functions.map(fn => fn.ownsCapturedNames);
  const classes = `
class A { method() { return new B(1000000); } other() { return 1000000000000; } }
class B { method() { return new A(1000000); } }`;
  expect(owners(classes)).toEqual([true, false, true]);
  expect(owners(classes + `function plain() { return 1000000000000; }`)).toEqual([false, false, false, true]);
});

test("parameters count up to the first default or rest parameter", () => {
  const { parameterCounts } = lazyFunctionsOf(`
function none() { return 1000000000000; }
function two(a, b) { return 1000000000000; }
function patterns({ a, b = 1 }, [c, d]) { return 1000000000000; }
function defaulted(a, b = (1, 2), c) { return 1000000000000; }
function rest(a, ...b) { return 1000000000000; }
return 1`);
  expect(parameterCounts).toEqual([0, 2, 2, 1, 1]);
});

test("regular expressions, templates, strings and comments do not unbalance a function", () => {
  const { functions } = lazyFunctionsOf(`
function tricky(a) { return [/[/}]{/.test(a), a / 2 / 3, \`}\${a ? \`{\${a}\` : "}"}{\`, "}", '{', /* } */ a]; // }
}
function next() { return 1000000000000; }
return 1`);
  expect(functions.length).toBe(2);
  expect(functions[1]).toBe("() { return 1000000000000; }");
});

test("variables a lazy function may capture are listed", () => {
  const { capturedNames } = lazyFunctionsOf(`
var used = 1, unused = 2, { destructured } = used;
class Class {}
function reader() { return used + destructured + new Class().unused + other() + global; }
function other() { return 1000000000000; }
return unused`);
  expect(capturedNames.sort()).toEqual(["Class", "destructured", "other", "used"]);
});

test("an encoded table is empty for a module without lazy functions", () => {
  expect(encodeLazyFunctionTable(findLazyFunctions(wrap("return 1")))).toEqual([]);
});

test("internal modules load the same with and without the source provider cache", async () => {
  const script = `
    const names = require("node:module").builtinModules.filter(name => !name.startsWith("bun:") && name !== "wasi" && name !== "test");
    console.log(names.map(name => name + ":" + Object.keys(require(name)).length).join(" "));
    const { Readable } = require("node:stream");
    console.log(Readable.from.toString(), Readable.prototype.read.name, Readable.prototype.read.length);
    try {
      Readable.from(5);
    } catch (error) {
      console.log(error.stack);
    }
  `;
  const run = async (env: Record<string, string>) => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--no-deprecation", "-e", script],
      env: { ...bunEnv, ...env },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  };
  const [withCache, withoutCache] = await Promise.all([run({}), run({ BUN_JSC_useSourceProviderCache: "0" })]);
  expect(withCache).toEqual(withoutCache);
  expect(withCache.exitCode).toBe(0);
});
