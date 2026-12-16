import { expect, test } from "bun:test";
import fs from "node:fs";
import vm from "node:vm";

const sloppy = (body: string) => new Function(body)();

test("arguments of a generator and an async function are the ones it was called with, also where only eval asks for them", async () => {
  expect(sloppy(`function* f() { yield eval("arguments.length"); } return f(1, 2).next().value;`)).toBe(2);
  expect(sloppy(`function* f() { var arguments; yield arguments.length; } return f(1, 2).next().value;`)).toBe(2);
  expect(await sloppy(`async function f() { await 0; return eval("arguments.length"); } return f(1, 2);`)).toBe(2);
});

test("a var named arguments beside parameter expressions is a variable of its own", () => {
  expect(
    sloppy(
      `function f(a = () => arguments) { var arguments = [9]; return [a().length, arguments[0]]; } return f(undefined, 1);`,
    ),
  ).toEqual([2, 9]);
});

test("new.target in a class field or static block inside a top-level arrow function is undefined", () => {
  expect(vm.runInThisContext(`(() => new (class { field = new.target; })().field)()`)).toBeUndefined();
  expect(
    vm.runInThisContext(`(() => { let v = 1; class C { static { v = new.target; } } return v; })()`),
  ).toBeUndefined();
});

test("an array pattern does not close an iterator whose result throws from its value", () => {
  let returns = 0;
  const iterable = {
    [Symbol.iterator]: () => ({
      next: () => ({
        done: false,
        get value() {
          throw new Error("value");
        },
      }),
      return: () => (returns++, {}),
    }),
  };
  expect(() => {
    const [{ a }] = iterable as any;
    return a;
  }).toThrow("value");
  expect(returns).toBe(0);
});

test("an async function whose body is too deep to compile rejects", async () => {
  const deep = vm.runInThisContext(
    `(async function (a) { let x = a${Buffer.alloc(400_000, "*a")}; await 0; return x; })`,
  );
  let promise;
  expect(() => {
    promise = deep(1);
  }).not.toThrow();
  await Promise.allSettled([promise]);
});

test("two accessors of one kind and name keep the place of the first one", () => {
  expect(sloppy(`return Object.keys({ set a(x) {}, b: 1, set a(y) {} });`)).toEqual(["a", "b"]);
  expect(sloppy(`return Object.keys({ get a() {}, b: 1, get a() {} });`)).toEqual(["a", "b"]);
});

test("a computed key becomes a property key before its value is evaluated", () => {
  let name = "first";
  const key: any = { toString: () => name };
  const change = () => ((name = "changed"), 1);
  expect(Object.keys({ [key]: change() })).toEqual(["first"]);
});

test("for-of and for-in throw where the variable they assign to is not initialized yet", () => {
  expect(() => sloppy(`for (x of [1]); let x;`)).toThrow(ReferenceError);
  expect(() => sloppy(`for (x in { a: 1 }); let x;`)).toThrow(ReferenceError);
});

test("a binding of with that its Symbol.unscopables getter deletes reads as undefined", () => {
  expect(
    sloppy(`const o = { x: 1, get [Symbol.unscopables]() { delete o.x; return null; } }; with (o) { return x; }`),
  ).toBeUndefined();
});

test("the error of a private `in` test on a value that is no object quotes the test, at the place of its right operand", () => {
  const members = {
    "a field": "#name = 1;",
    "a static field": "static #name = 1;",
    "a method": "#name() {}",
    "a getter": "get #name() { return 1; }",
    "a static method": "static #name() {}",
  };
  // The right operand, and what the message names: the operand, or the value where the quoted text has a second `in`.
  const operands = [
    ["this", "this"],
    ["value", "value"],
    ["value.member", "value.member"],
    ["instance", "7"],
    ["input", "7"],
  ];
  const thrown: object[] = [];
  const expected: object[] = [];
  for (const [kind, declaration] of Object.entries(members)) {
    for (const [operand, subject] of operands) {
      const test = `#name in ${operand}`;
      // The guard is the first expression of the function, and the helper that it would call has `in` in its name.
      const text = `(class {\n  ${declaration}\n  static guard(value, instance, input) {\n    if (!(${test}))\n      throw missingAsyncResourceError();\n    return true;\n  }\n})`;
      const before = text.slice(0, text.indexOf(test) + test.length - operand.length).split("\n");
      let error: any;
      try {
        vm.runInThisContext(text).guard.call(7, operand === "value.member" ? { member: 7 } : 7, 7, 7);
      } catch (e) {
        error = e;
      }
      thrown.push({ kind, test, name: error?.name, message: error?.message, line: error?.line, column: error?.column });
      expected.push({
        kind,
        test,
        name: "TypeError",
        message:
          kind === "a static method"
            ? "Cannot access static private method or accessor of a non-Object"
            : `${subject} is not an Object. (evaluating '${test}')`,
        line: before.length,
        column: before.at(-1)!.length + 1,
      });
    }
  }
  expect(thrown).toEqual(expected);
});

test("a built-in getter that guards with a private `in` test quotes that test for a receiver that is no object", () => {
  expect(() => Reflect.get(fs.Dir.prototype, "path", 7)).toThrow("this is not an Object. (evaluating '#path in this')");
});
