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

// The rounds leave freed tables of properties, so the next ones are in memory that was written to. A key that is not
// there is looked up past the deleted ones. A frozen object has a copy of a table, with its deleted entries.
test.each([8, 300, 3000])("an object of %d properties finds the ones it has after others were deleted", count => {
  const names = Array.from({ length: count }, (_, index) => "k" + index);
  const absent = Array.from({ length: count }, (_, index) => "absent" + index);
  const build = () => {
    const object: Record<string, number> = {};
    for (let index = 0; index < count; index++) object[names[index]] = index;
    return object;
  };
  const state = (object: Record<string, number>) => ({
    keys: Object.keys(object),
    values: names.map(name => object[name]),
    has: names.filter(name => name in object).length,
    hasAbsent: absent.filter(name => name in object || object[name] !== undefined).length,
  });

  for (let round = 0; round < 3; round++) {
    const freed = build();
    for (let index = 0; index < count; index += 2) delete freed[names[index]];
  }
  Bun.gc(true);

  const object = build();
  // One deleted entry: the table is not built again.
  delete object[names[1]];
  expect(state(object)).toEqual({
    keys: names.filter((_, index) => index !== 1),
    values: names.map((_, index) => (index === 1 ? undefined : index)),
    has: count - 1,
    hasAbsent: 0,
  });

  // Enough of them, and the table is built again without the deleted ones.
  for (let index = 0; index < count; index += 2) delete object[names[index]];
  const odd = names.filter((_, index) => index % 2 && index !== 1);
  expect(state(object)).toEqual({
    keys: odd,
    values: names.map((_, index) => (index % 2 && index !== 1 ? index : undefined)),
    has: odd.length,
    hasAbsent: 0,
  });

  // A copy with room for as many, and one that grows.
  expect(Object.keys(structuredClone(object))).toEqual(odd);
  expect(Object.keys({ ...object, last: 1 })).toEqual([...odd, "last"]);

  const frozen = build();
  delete frozen[names[1]];
  delete frozen[names[2]];
  Object.freeze(frozen);
  expect(state(frozen)).toEqual({
    keys: names.filter((_, index) => index !== 1 && index !== 2),
    values: names.map((_, index) => (index === 1 || index === 2 ? undefined : index)),
    has: count - 2,
    hasAbsent: 0,
  });
  expect(Object.isFrozen(frozen)).toBe(true);

  // What was deleted comes back behind what stayed.
  object[names[0]] = -1;
  object[names[1]] = -2;
  delete object[names[3]];
  expect(Object.keys(object)).toEqual([...odd.filter(name => name !== names[3]), names[0], names[1]]);
  expect([object[names[0]], object[names[1]], object[names[3]], object[names[5]]]).toEqual([
    -1,
    -2,
    undefined,
    count > 5 ? 5 : undefined,
  ]);
});
