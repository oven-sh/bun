// Object.hasOwn, hasOwnProperty and propertyIsEnumerable under written names on objects of several shapes: fields laid late, deleted, defined, frozen, accessors, above, extra names, instances, dictionaries, null and undefined.
const attempt = f => {
  try {
    return String(f());
  } catch (e) {
    return e.name;
  }
};
class A {
  a = 1;
  b = 2;
}
class B {
  b = 1;
}
class C extends A {
  c = 3;
  get g() {
    return 1;
  }
}
class D {
  constructor(x) {
    if (x) this.a = 1;
    this.b = 2;
  }
}
const shapes = {
  ab: () => ({ a: 1, b: 2 }),
  b: () => ({ b: 1 }),
  bca: () => ({ b: 1, c: 2, a: 3 }),
  z: () => ({ z: 1 }),
  none: () => ({}),
  undef: () => ({ a: undefined, z: 1 }),
  late: () => {
    const o = { z: 1 };
    o.a = 2;
    return o;
  },
  lateOther: () => {
    const o = { z: 1 };
    o.q = 2;
    return o;
  },
  deleted: () => {
    const o = { a: 1, z: 2 };
    delete o.a;
    return o;
  },
  deletedLate: () => {
    const o = { z: 2 };
    o.a = 1;
    delete o.a;
    return o;
  },
  again: () => {
    const o = { a: 1 };
    delete o.a;
    o.a = 2;
    return o;
  },
  defined: () => Object.defineProperty({ z: 1 }, "a", { value: 1 }),
  hidden: () => Object.defineProperty({ a: 1 }, "a", { enumerable: false }),
  getter: () => ({
    get a() {
      return 1;
    },
  }),
  getterDefined: () =>
    Object.defineProperty({}, "a", {
      get() {
        return 1;
      },
      configurable: true,
    }),
  frozen: () => Object.freeze({ a: 1 }),
  frozenOther: () => Object.freeze({ z: 1 }),
  above: () => Object.create({ a: 1 }),
  dict: () => Object.create(null),
  dictA: () => Object.assign(Object.create(null), { a: 1 }),
  key: () => {
    const o = { z: 1 };
    o["a" + ""] = 1;
    return o;
  },
  keyOther: () => {
    const o = { z: 1 };
    o["k" + Math.floor(1.5)] = 1;
    return o;
  },
  assign: () => Object.assign({ z: 1 }, { a: 2 }),
  spread: () => ({ z: 1, ...{ a: 2 } }),
  parsed: () => JSON.parse('{"a":1}'),
  parsedOther: () => JSON.parse('{"y":1}'),
  A: () => new A(),
  B: () => new B(),
  C: () => new C(),
  Dyes: () => new D(true),
  Dno: () => new D(false),
  Alate: () => Object.assign(new B(), { a: 5 }),
  array: () => [1],
  arrayNamed: () => Object.assign([1], { a: 1 }),
  fn: () => function a() {},
  fnNamed: () => Object.assign(() => 1, { a: 1 }),
  text: () => "a",
  boxed: () => new String("a"),
  number: () => 5,
  date: () => new Date(0),
  map: () => new Map(),
  error: () => new Error("a"),
  proxy: () => new Proxy({ a: 1 }, {}),
  nul: () => null,
  nothing: () => undefined,
  symbol: () => Symbol("a"),
  cls: () => A,
  wrapped: () => Object.create(new A()),
  elements: () => ({ 0: 1, a: 2 }),
  many: () => {
    const o = {};
    for (let i = 0; i < 80; i++) o["n" + i] = i;
    return o;
  },
  manyA: () => {
    const o = { a: 1 };
    for (let i = 0; i < 80; i++) o["n" + i] = i;
    return o;
  },
};
const few = [shapes.ab, shapes.b, shapes.bca, shapes.z];
const asks = {
  hasOwn: o => Object.hasOwn(o, "a"),
  own: o => o.hasOwnProperty("a"),
  call: o => Object.prototype.hasOwnProperty.call(o, "a"),
  enumerable: o => Object.prototype.propertyIsEnumerable.call(o, "a"),
  b: o => Object.hasOwn(o, "b"),
  z: o => Object.hasOwn(o, "z"),
  missing: o => Object.hasOwn(o, "missing"),
  toString: o => Object.hasOwn(o, "toString"),
  constructor: o => Object.hasOwn(o, "constructor"),
  proto: o => Object.hasOwn(o, "__proto__"),
  g: o => Object.hasOwn(o, "g"),
  n5: o => Object.hasOwn(o, "n5"),
  zero: o => Object.hasOwn(o, "0"),
  length: o => Object.hasOwn(o, "length"),
  q: o => Object.hasOwn(o, "q"),
  both: o => (Object.hasOwn(o, "a") && Object.hasOwn(o, "b") ? o.a : "-"),
  reflect: o => Reflect.has(o, "a"),
  inn: o => "a" in o,
  get: o => Reflect.get(o, "a"),
};
for (let turn = 0; turn < 3; turn++)
  for (const [q, ask] of Object.entries(asks)) {
    let line = q;
    for (const [s, make] of Object.entries(shapes)) line += " " + s + "=" + attempt(() => ask(make()));
    console.log(line);
  }
// Arrays whose elements are known to be of these shapes.
const os = [{ a: 1, b: 2 }, { b: 3, c: 4, a: 5 }, { z: 1 }];
const is = [new A(), new B(), new C(), new D(true), new D(false)];
function count(list, n) {
  let r = 0;
  for (let i = 0; i < n; i++) {
    const o = list[i % list.length];
    if (Object.hasOwn(o, "a")) r += 1;
    if (o.hasOwnProperty("z")) r += 100;
    if (Object.prototype.hasOwnProperty.call(o, "c")) r += 10000;
  }
  return r;
}
function literals(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = i % 3 === 0 ? { a: i } : i % 3 === 1 ? { b: i } : { a: i, c: 1 };
    r += Object.hasOwn(o, "a") ? o.a : Object.hasOwn(o, "b") ? "b" : "?";
  }
  return r;
}
function changed(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = i & 1 ? { a: i, b: 1 } : { b: 2 };
    if (i % 5 === 1) delete o.a;
    if (i % 5 === 2) o.a = 1;
    if (i % 7 === 3) o["a"] = undefined;
    r += Object.hasOwn(o, "a") ? 1 : 0;
  }
  return r;
}
function field(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const node = { kind: i % 3, ...(i % 3 ? { children: [] } : {}) };
    r.push(Object.hasOwn(node, "children"));
  }
  return r.join("");
}
for (let turn = 0; turn < 3; turn++) {
  console.log(count(os, 12), count(is, 15), literals(9), changed(40), field(6));
  if (turn === 0) os.push({ a: 1, z: 2 }, shapes.late());
  if (turn === 1) {
    os.push(shapes.deleted(), shapes.frozen());
    Object.defineProperty(os[2], "a", { value: 1 });
    is[1].a = 5;
  }
}
console.log(
  attempt(() => count([undefined], 1)),
  attempt(() => count([null, {}], 2)),
  count([5, "a", true], 3),
);
