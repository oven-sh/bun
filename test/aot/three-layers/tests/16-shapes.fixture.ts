import { check } from "../src/show";
import {
  makePoint,
  makeWide,
  readX,
  sumXY,
  setX,
  keysOf,
  Circle,
  Shape,
  callArea,
  callMethod,
  readName,
} from "fake-shapes";
import { Vec2, total, sumField, grow, sizeOf, nameOf, Dog, Animal } from "fake-typed";
import { makeUser, Square, Vec3 } from "../src/models";
const F = "16";
check(F, "objects grown here, read there", () => {
  const p: any = makePoint(1, 2);
  p.z = 3;
  p.w = 4;
  delete p.x;
  const q: any = makePoint(1, 2);
  q.x = "text";
  const r: any = { y: 5, x: 6 };
  const s: any = Object.create(makePoint(7, 8));
  return [
    readX(p),
    sumXY(p),
    sumXY(q),
    sumXY(r),
    sumXY(s),
    keysOf(s),
    setX(s, 1),
    keysOf(s),
    sumXY({ x: 1n, y: 2n }),
    sumXY({
      get x() {
        return 10;
      },
      y: 1,
    }),
  ];
});
check(F, "typed code over records of other shapes", () => [
  sumField([
    { n: 1 },
    { n: 2, extra: true } as any,
    Object.assign(Object.create(null), { n: 3 }),
    new (class {
      n = 4;
    })(),
    {
      get n() {
        return 5;
      },
    },
  ]),
  grow({ n: 1, label: "a" }),
  grow({ label: "b", n: 2 }),
  grow(Object.assign(makeUser(1), { n: 1, label: "u" })),
  sizeOf({ size: 1 }),
  sizeOf({ size: 2, label: "l" }),
  sizeOf(makeUser(2)),
  sizeOf({ label: undefined, size: 3 }),
  nameOf(new Square("sq", 1)),
  nameOf(new Dog("d")),
  nameOf(function named() {}),
]);
check(F, "typed instances changed from outside", () => {
  const v: any = new Vec2(1, 2);
  v.extra = 1;
  delete v.y;
  const w: any = new Vec2(1, 2);
  w.x = "s";
  const u = Object.setPrototypeOf({ x: 3, y: 4 }, Vec2.prototype) as Vec2;
  return [
    v.parts(),
    v.length,
    String(w),
    w.add(new Vec2(1, 1)).parts(),
    u.parts(),
    u.length,
    u instanceof Vec2,
    total([u, new Vec2(1, 1)]).parts(),
    new Vec2(1, 1).equals(u),
  ];
});
check(F, "prototypes patched here, used there", () => {
  const old = Circle.prototype.area;
  Circle.prototype.area = function (this: Circle) {
    return -this.r;
  };
  const a = [callArea(new Circle("c", 2)), new Circle("c", 3).describe(), new Circle("c", 4).doubled()];
  Circle.prototype.area = old;
  (Shape.prototype as any).extra = function (this: Shape) {
    return "extra " + this.name;
  };
  const b = [callMethod(new Square("s", 1), "extra"), callArea(new Circle("c", 1))];
  delete (Shape.prototype as any).extra;
  return [a, b, "extra" in new Square("s", 1)];
});
check(F, "typed prototypes patched", () => {
  const old = Vec2.prototype.parts;
  Vec2.prototype.parts = function (this: Vec2) {
    return [this.y, this.x];
  };
  const out = [String(new Vec2(1, 2)), [...new Vec2(1, 2)], String(new Vec3(1, 2, 3)), total([new Vec2(1, 2)]).parts()];
  Vec2.prototype.parts = old;
  return [out, String(new Vec2(1, 2))];
});
check(F, "setPrototypeOf between layers", () => {
  const d = new Dog("d");
  Object.setPrototypeOf(d, Square.prototype);
  const s = new Square("s", 2);
  Object.setPrototypeOf(s, Dog.prototype);
  return [
    d instanceof Square,
    d instanceof Animal,
    (d as any).area(),
    readName(d),
    (s as any).speak(),
    s instanceof Dog,
    (() => {
      try {
        return (d as any).id;
      } catch (e) {
        return (e as Error).name;
      }
    })(),
  ];
});
check(F, "seal, preventExtensions, freeze", () => {
  "use strict";
  const v = Object.seal(new Vec2(1, 2)),
    s = Object.preventExtensions(new Square("s", 1)),
    f = Object.freeze(new Vec2(5, 5));
  const out: unknown[] = [v.scale(2).parts()];
  try {
    (s as any).more = 1;
    out.push("no throw");
  } catch (e) {
    out.push((e as Error).name);
  }
  try {
    f.scale(2);
    out.push("no throw");
  } catch (e) {
    out.push((e as Error).name);
  }
  s.side = 4;
  out.push(s.area(), f.parts(), s.withTag("t").tags);
  return out;
});
check(F, "many shapes at one place", () => {
  const list: any[] = [];
  for (let i = 0; i < 40; i++) {
    const o: any = {};
    for (let k = 0; k < i % 7; k++) o["p" + k] = k;
    o.x = i;
    o.y = 1;
    list.push(o);
  }
  return [list.reduce((a, o) => a + sumXY(o), 0), list.map(readX).slice(-3), makeWide(1).e.inner + makeWide(2).d[0]!];
});
