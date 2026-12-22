import { check } from "../src/show";
import { plain, arrow, holder, WithStatics, ownNames, forIn, getAt, putAt } from "fake-shapes/more";
import { makeAdder, Vec2, apply } from "fake-typed";
import { Square } from "../src/models";
import { typedSum, Middle } from "../src/middle";
const F = "26";
const fns: Record<string, any> = {
  plain,
  arrow,
  method: holder.method,
  later: holder.later,
  gen: holder.gen,
  computed: holder.computed,
  adder: makeAdder(1),
  makeAdder,
  typedSum,
  apply,
  add: Vec2.prototype.add,
  area: Square.prototype.area,
  staticMethod: WithStatics.method,
  getter: Object.getOwnPropertyDescriptor(holder, "got")!.get,
};
check(F, "name, length, prototype", () =>
  Object.keys(fns).map(k => [
    k,
    fns[k].name,
    fns[k].length,
    typeof fns[k].prototype,
    Object.getOwnPropertyNames(fns[k]).sort().join(),
    ownNames(fns[k]).sort().join(),
  ]),
);
check(F, "classes as objects", () =>
  [WithStatics, Vec2, Square, Middle].map(C => [
    C.name,
    C.length,
    Reflect.ownKeys(C).map(String).sort(),
    ownNames(C.prototype).sort(),
    C.prototype.constructor === C,
    forIn(C),
    Object.getOwnPropertyDescriptor(C, "prototype"),
    typeof C,
    String(C).slice(0, 5),
  ]),
);
check(F, "properties put on foreign functions", () => {
  const out: unknown[] = [];
  for (const k of ["plain", "arrow", "adder", "typedSum", "add"]) {
    const f = fns[k];
    f.extra = k;
    putAt(f, "more", 1);
    f[Symbol.for("s")] = 2;
    out.push([
      f.extra,
      getAt(f, "extra"),
      f.more,
      Object.keys(f),
      forIn(f),
      (() => {
        try {
          f(1, 2);
          return "returns";
        } catch (e) {
          return (e as Error).name;
        }
      })(),
    ]);
    delete f.extra;
    delete f.more;
    delete f[Symbol.for("s")];
  }
  return out;
});
check(F, "statics written from here", () => {
  (WithStatics as any).added = 1;
  WithStatics.a++;
  (Square as any).shared = [1];
  (Vec2 as any).label = "v";
  const out = [
    WithStatics.method() > 1,
    WithStatics.hidden,
    WithStatics.fromBlock,
    getAt(WithStatics, "added"),
    getAt(Square, "shared"),
    getAt(Vec2, "label"),
    Object.keys(WithStatics).includes("added"),
  ];
  delete (WithStatics as any).added;
  delete (Square as any).shared;
  delete (Vec2 as any).label;
  return out;
});
check(F, "renaming", () => {
  const f = makeAdder(2);
  Object.defineProperty(f, "name", { value: "renamed" });
  Object.defineProperty(f, "length", { value: 9 });
  const g = plain.bind(null, 1);
  return [f.name, f.length, f(1), g.name, g.length, g(2), delete (f as any).name, f.name, arrow.bind(null).name];
});
check(F, "calls that must throw", () =>
  [
    () => (Vec2 as any)(1, 2),
    () => (Square as any).call({}, "s", 1),
    () => new (arrow as any)(),
    () => new (holder.method as any)(),
    () => new (holder.gen as any)(),
    () => (WithStatics as any)(),
    () => new (makeAdder(1) as any)(),
  ].map(f => {
    try {
      f();
      return "no throw";
    } catch (e) {
      return (e as Error).name;
    }
  }),
);
check(F, "call, apply, Reflect", () => [
  Function.prototype.call.call(plain, null, 1, 2),
  Function.prototype.apply.call(typedSum, null, [1, 2]),
  Reflect.apply(makeAdder(1), undefined, [1]),
  Reflect.construct(Vec2, [1, 2]).parts(),
  Reflect.construct(
    function (this: any) {
      this.own = 1;
    } as any,
    [],
    Vec2,
  ) instanceof Vec2,
  typeof Function.prototype.toString.call(plain),
  plain.call.length,
]);
check(F, "instanceof Function and friends", () =>
  Object.keys(fns).map(k =>
    [
      fns[k] instanceof Function,
      Object.getPrototypeOf(fns[k]).constructor.name,
      Object.prototype.toString.call(fns[k]),
    ].join(),
  ),
);
