// A body asks for names that only some kinds have (if (it.isTall), it.roof !== undefined) and uses others that all have: what is only asked for says nothing of the kind that comes, so any kind comes as well as another.
"use strict";
class Shape {
  constructor(size) {
    this.size = size;
    this.seen = 0;
  }
  get area() {
    return this.size * 2;
  }
}
class Tower extends Shape {
  constructor(size, roof) {
    super(size);
    this.roof = roof;
  }
}
Tower.prototype.isTall = true;
class Shed extends Shape {
  constructor(size, door) {
    super(size);
    this.door = door;
    this.isSmall = true;
  }
  get area() {
    return this.size;
  }
}
class Tent extends Shape {
  constructor(size) {
    super(size);
    this.poles = [1, 2, 3];
  }
  isTall() {
    return false;
  }
}
class Silo extends Tower {
  constructor(size, roof, grain) {
    super(size, roof);
    this.grain = grain;
  }
  get area() {
    return super.area + this.grain;
  }
}
function price(it) {
  let sum = it.area;
  if (it.isTall) sum += it.size;
  if (it.isSmall) sum -= 1;
  if (it.roof !== undefined) sum += it.roof;
  else if (it.poles) sum += it.poles.length;
  it.seen++;
  return sum;
}
function covered(it) {
  return "roof" in it ? it.roof : it.door === undefined ? 0 : it.door ? 1 : -1;
}
function kind(it) {
  if (it.grain !== undefined) return "g" + it.grain;
  if (typeof it.isTall === "function") return "f" + it.isTall();
  return it.isTall ? "t" : it.isSmall ? "s" : "?";
}
function nearest(it, list) {
  let best = null;
  for (const other of list)
    if (
      other !== it &&
      other.size !== undefined &&
      (best === null || Math.abs(other.size - it.size) < Math.abs(best.size - it.size))
    )
      best = other.isSmall && !it.isSmall ? best : other;
  return best === null ? "none" : kind(best) + best.size;
}
function count(list) {
  const out = { tall: 0, small: 0, grain: 0, other: 0 };
  for (const it of list) {
    if (it.isTall) out.tall++;
    else if (it.isSmall) out.small++;
    else out.other++;
    if (it.grain) out.grain += it.grain;
    if (it.lost === undefined && it.seen > 2) it.lost = it.seen;
  }
  return Object.values(out).join();
}
const make = () => [
    new Tower(3, 1.5),
    new Shed(1, true),
    new Tent(2),
    new Silo(5, 2, 40),
    new Shape(4),
    new Shed(0.5, false),
  ],
  told = run => {
    try {
      return String(run());
    } catch (error) {
      return error.constructor.name;
    }
  };
for (let k = 0; k < 120; k++) {
  const all = make();
  for (const it of all) {
    price(it);
    covered(it);
    kind(it);
    nearest(it, all);
  }
  count(all);
}
const all = make();
console.log(
  all.map(price).join(),
  all.map(covered).join(),
  all.map(kind).join(),
  all.map(it => nearest(it, all)).join(),
  count(all),
);
for (let k = 0; k < 3; k++) all.forEach(price);
console.log(count(all), all.map(it => it.lost + ":" + Object.keys(it).length).join());
const others = [
  { size: 2, area: 1 },
  Object.create(new Silo(1, 2, 3)),
  Object.assign(new Shape(1), { isTall: "yes", roof: null }),
  new Proxy(new Shed(7, true), {}),
  [1, 2],
  "text",
  5,
  true,
  Symbol.iterator,
  () => 1,
  null,
  undefined,
  Object.create(null),
  new Map([["size", 1]]),
];
for (const it of others)
  console.log(
    told(() => price(it)),
    told(() => covered(it)),
    told(() => kind(it)),
    told(() => nearest(it, all)),
    told(() => count([it])),
    told(() => nearest(all[0], [it, all[1]])),
  );
const asked = [];
const loud = new Proxy(
  {},
  {
    get(o, k) {
      asked.push("g" + String(k));
      return k === "size" || k === "area" ? 2 : undefined;
    },
    has(o, k) {
      asked.push("h" + k);
      return false;
    },
    set(o, k, v) {
      asked.push("s" + k + v);
      return true;
    },
  },
);
console.log(
  told(() => price(loud)),
  told(() => covered(loud)),
  told(() => kind(loud)),
  told(() => count([loud])),
  asked.join(" "),
);
Shape.prototype.isSmall = 1;
Shape.prototype.roof = 0.25;
console.log(make().map(price).join(), make().map(covered).join(), make().map(kind).join(), count(make()));
delete Shape.prototype.roof;
delete Tower.prototype.isTall;
console.log(make().map(price).join(), make().map(kind).join());
Object.defineProperty(Shape.prototype, "grain", {
  get() {
    return this.size > 2 ? 9 : undefined;
  },
  configurable: true,
});
console.log(
  told(() => make().map(kind).join()),
  told(() => count(make())),
  told(() => new Silo(1, 1, 1).grain),
  kind(new Tower(3, 1)),
  kind(new Shape(1)),
);
delete Shape.prototype.grain;
const late = new Tent(6);
late.grain = 0;
late.isSmall = NaN;
console.log(price(late), covered(late), kind(late), count([late, late]));
delete late.poles;
late.roof = undefined;
console.log(price(late), covered(late), Object.keys(late).join());
