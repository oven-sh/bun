// Members of a class under numbers that the program computes are found under whatever spells the number, off an heir too.
const out = [];
const log = (...values) => out.push(values.map(String).join(" "));
const Kinds = { sphere: 1, plane: 2, box: 4, none: undefined };
const Pairs = {
  sphereSphere: Kinds.sphere,
  spherePlane: Kinds.sphere | Kinds.plane,
  planeBox: Kinds.plane | Kinds.box,
};

class Body {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
  dot(other) {
    return this.x * other.x + this.y * other.y;
  }
}
class Resolver {
  constructor(owner) {
    this.owner = owner;
    this.seen = [];
  }
  get [Pairs.sphereSphere]() {
    return this.spheres;
  }
  get [Pairs.spherePlane]() {
    return this.spheresAndPlanes;
  }
  [Pairs.planeBox](a, b) {
    this.seen.push("planeBox");
    a.x = "now a text";
    return a.y + b.y;
  }
  set [1.5](value) {
    this.seen.push("set " + value);
  }
  [NaN]() {
    return "not a number";
  }
  [Kinds.none]() {
    return "undefined";
  }
  [Kinds.sphere === 1]() {
    return "true";
  }
  [-0]() {
    return "zero";
  }
  [2 ** 40]() {
    return "large";
  }
  spheres(a, b) {
    this.seen.push("spheres");
    return a.dot(b);
  }
  spheresAndPlanes(a, b) {
    this.seen.push("spheresAndPlanes");
    return a.x - b.x;
  }
  resolve(key, a, b) {
    const found = this[key];
    return found ? found.call(this, a, b) : "nothing";
  }
}
class Heir extends Resolver {
  spheres(a, b) {
    return "heir " + super.spheres(a, b);
  }
  get [Pairs.spherePlane]() {
    return () => "heir's own";
  }
}
const named = value =>
  [
    value[1],
    value["1"],
    value[6],
    value["6"],
    value[5],
    value.NaN,
    value.undefined,
    value.true,
    value["0"],
    value["1099511627776"],
    value["1.5"],
  ]
    .map(found => typeof found)
    .join();
for (const resolver of [new Resolver("a"), new Heir("b")]) {
  for (let turn = 0; turn < 40; turn++) {
    const a = new Body(turn, turn / 2);
    const b = new Body(2, turn - 1);
    const answers = [];
    for (let key = 0; key < 9; key++) answers.push(resolver.resolve(key, a, b));
    if (turn % 13 === 0) log(turn, answers.join(), a.x, a.dot(b));
  }
  for (const key of ["1", "6", NaN, undefined, true, "true", "undefined", -0, 2 ** 40, 1.5, "spheres", "nothing"]) {
    const found = resolver[key];
    log(String(key), typeof found, found ? found.name : "-");
  }
  resolver[1.5] = 8;
  resolver["1.5"] = 9;
  log(
    named(resolver),
    resolver.seen.length,
    resolver.seen.at(-1),
    resolver.owner,
    1 in resolver,
    6 in resolver,
    7 in resolver,
  );
  log(Object.keys(resolver), Object.getOwnPropertyNames(Object.getPrototypeOf(resolver)).sort());
}
console.log(out.join("\n"));
