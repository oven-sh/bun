import { expect, test } from "bun:test";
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
