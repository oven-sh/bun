import { check } from "../src/show";
import * as ops from "fake-shapes/ops";
import { Gauge } from "fake-typed/slots";
import { Vec2, Temperature, makeItem } from "fake-typed";
import { Square, Vec3, makeUser } from "../src/models";
import { HotB } from "../src/hot";
const F = "45";
class Local {
  n = 1;
  name = "local";
  level = "mine";
  get got() {
    return this.n + 1;
  }
}
const things = (): any[] => [
  new Local(),
  new Gauge(),
  new Vec3(1, 2, 3),
  new Square("s", 2),
  makeUser(3),
  makeItem(2),
  new HotB(4),
  ops.slotAccessors(5),
  { a: 1, [Symbol.for("s")]: 2, 3: "three" },
  Object.create(new Local()),
  [7, 8],
  "str",
];
const hereForIn = (o: any) => {
  let s = "";
  for (const k in o) s += k + "=" + String(o[k]).slice(0, 12) + ";";
  return s;
};
check(F, "for-in with reads", () =>
  things().map(o => [
    ops.sumForIn(o) === hereForIn(o),
    ops.sumForIn(o).length,
    ops.countOwn(o),
    Object.keys(ops.copyForIn(o)).length,
  ]),
);
check(F, "for-in while the object changes", () => {
  const o: any = new Local();
  const seen: string[] = [];
  for (const k in o) {
    seen.push(k);
    delete o.level;
    o.added = 1;
  }
  const g: any = new Gauge();
  const seen2: string[] = [];
  for (const k in g) {
    seen2.push(k);
    if (k === "level") delete g.mode;
  }
  return [seen, seen2.length, seen2.includes("mode")];
});
check(F, "super in a literal of the package over parents of every layer", () =>
  [
    {
      hi() {
        return "test hi";
      },
      prop: "test prop",
      k: 1,
    },
    new (class {
      hi() {
        return "class hi";
      }
      get prop() {
        return "class prop";
      }
      set prop(v: string) {
        (this as any).stored = v;
      }
      k = 2;
    })(),
    Object.assign(new Vec2(1, 2), {
      hi() {
        return "vec hi";
      },
      prop: "vec prop",
    }),
  ].map(parent => {
    const w = ops.setParent(ops.withSuper, parent);
    try {
      w.prop = "set";
    } catch (e) {
      return (e as Error).name;
    }
    const out = [w.hi(), w.prop, w.at("k"), w.at("hi") === (parent as any).hi, Object.keys(w)];
    delete w.stored;
    if (Object.hasOwn(w, "prop") && !Object.getOwnPropertyDescriptor(w, "prop")!.get) delete w.prop;
    return out;
  }),
);
check(F, "accessors in slots", () => {
  const s = ops.slotAccessors(3);
  const a = [s.got, s.only, s.plain];
  s.got = 4;
  s.plain = 9;
  const { got, only } = s;
  return [
    a,
    got,
    only,
    { ...s },
    JSON.stringify(s),
    Object.entries(s),
    Object.getOwnPropertyDescriptor(s, "got")!.set!.length,
  ];
});
check(F, "accessors and methods added by the package", () =>
  things()
    .filter(o => typeof o === "object")
    .map(o => {
      ops.addAccessors(o, "extra");
      o.extra = 5;
      const m = ops.addMethods(o);
      return [o.extra, o._extra, m.added(), m.computed(), Object.keys(o).length];
    }),
);
check(F, "JSON there and here", () => {
  const big = (k: string, v: unknown) => (typeof v === "bigint" || typeof v === "symbol" ? String(v) : v);
  const l = things().filter(o => !(o instanceof Gauge));
  return [
    l.map(o => ops.jsonOf(o) === JSON.stringify(o)),
    ops.jsonOfAll(l),
    JSON.stringify(new Gauge(), big).length,
    l.map(ops.templateOf),
  ];
});
check(F, "maps under joined keys", () => {
  const u = makeUser(1),
    name = u.name;
  return [
    ops.putPair(name, 1, "a"),
    ops.putPair("x", u.id, "b"),
    ops.getPair("user1", 1),
    ops.getPair("user" + 1, "1"),
    ops.getPair("x", 1),
    ops.hasPair("user1:1"),
    ops.hasPair(name + ":" + u.id),
    ops.getPair("y", 1),
  ];
});
check(F, "arguments objects", () => {
  const a = ops.passArguments(1, "two", new Vec2(3, 3));
  function mine(..._: unknown[]) {
    return arguments;
  }
  return [
    ops.readArguments(a),
    ops.readArguments(mine("x", "y")),
    a.length,
    [...a].length,
    Object.prototype.toString.call(a),
    ops.sloppyArguments(1, 2, 3),
    ops.sloppyArguments(),
    ops.applyTo(ops.sloppyArguments, null, a),
    ops.applyTo(Math.max, null, mine(1, 5, 3)),
  ];
});
check(F, "apply and construct from lists", () => [
  ops.applyTo(Vec2.prototype.add, new Vec2(1, 1), [new Vec2(2, 2)]).parts(),
  ops.applyTo((...r: number[]) => r.length, null, { length: 3 }),
  ops.constructFrom(Vec3, [1, 2, 3]).parts(),
  ops.constructFrom(Square, ["c", 3]).area(),
  ops.constructFrom(Local, []).got,
  ops.constructFrom(Date, [0]).getTime(),
  ops.constructFrom(Array, [3]).length,
  (() => {
    try {
      return ops.applyTo(Local, null, []);
    } catch (e) {
      return (e as Error).name;
    }
  })(),
]);
check(F, "names given to functions", () => [
  ops.nameIt("given", function () {}).name,
  ops.nameIt("given", () => {}).name,
  ops.nameIt(Symbol("sym"), function () {}).name,
  ops.nameIt("kept", function own() {}).name,
  ops.anonymous().map(f => f.name),
  (() => {
    const [a, b, c] = ops.anonymous();
    const o = { a, b, c };
    return [o.a.name, o.b.name, o.c.name];
  })(),
  ops.nameIt("cls", class {}).name,
]);
check(F, "texts against the package's constants", () => [
  ops.startsWithPkg("pkg-mid-end"),
  ops.startsWithPkg("pkg-" + "mid" + "-end"),
  ops.startsWithPkg(ops.constant),
  ops.startsWithPkg(["pkg", "mid", "end"].join("-")),
  ops.startsWithPkg("other"),
  ops.constant === "pkg-mid-end",
  ops.constant.startsWith("pkg"),
  ops.constant.split("-"),
]);
check(F, "eval there and here", () => {
  const local = "local of the test";
  return [
    ops.evalIn("local"),
    ops.evalIn("1 + 1"),
    ops.evalIn("typeof table"),
    eval("local"),
    ops.evalIn("(function () { return typeof local; })()"),
    (0, eval)("typeof local"),
    new Function("a", "return a + 1")(1),
    ops.evalIn("new (class E { v = 2 })().v"),
  ];
});
check(F, "operators over objects of other layers", () => {
  const t = new Temperature(5),
    v = new Vec2(1, 2),
    s = new Square("s", 2);
  return [
    ops.add(t, 1),
    ops.add(v, "!"),
    ops.add(s, s),
    ops.add(1n, 2n),
    ops.add("a", null),
    ops.add([1], { a: 1 }),
    ops.less(t, 6),
    ops.less(s, 4),
    ops.less("a", "b"),
    ops.less(v, v),
    ops.negate(t),
    ops.negate(s),
    ops.negate("7"),
    ops.negate(null),
    (() => {
      try {
        return ops.add(1n, 1);
      } catch (e) {
        return (e as Error).name;
      }
    })(),
  ];
});
