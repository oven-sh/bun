// Fields that were guessed to be numbers are converted once each and in order, whatever unseen code has made of them.
// STATISTIC: SpeculativeBodies >= 2
// STATISTIC: UnprovenOperandsGuarded >= 1
// The compiler cannot tell which function this is, so what it is handed escapes.
const unseen = name => Reflect[process.argv[9] ?? name];
let log = "";
class Vector {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
  dot(other) {
    return this.x * other.x + this.y * other.y;
  }
  minus(other) {
    return new Vector(this.x - other.x, this.y - other.y);
  }
}
function distance(from, to, scale, limit) {
  const between = to.minus(from);
  const squared = between.dot(between) * scale - from.x / to.y;
  return squared > limit ? "far" : squared;
}
const converted = (name, value) => ({ valueOf: () => ((log += name), value) });
const values = [2, 0.25, -0, NaN, 2 ** 31, "3", null, undefined, true, converted("v", 4)];
values.push(unseen("get")(globalThis, "BigInt")(2), Symbol());
const changes = values.map(value => (object, key) => unseen("set")(object, key, value));
changes.push(
  (object, key) => unseen("deleteProperty")(object, key),
  (object, key) => unseen("defineProperty")(object, key, { get: () => ((log += "g"), converted(key, 6)) }),
  (object, key) => unseen("set")(object, key, { valueOf: () => (unseen("set")(object, "y", "8"), 1) }),
);
for (const change of changes) {
  for (let place = 0; place < 6; place++) {
    const operands = [new Vector(1.5, 2), new Vector(4, 6.5), new Vector(0.5, 100)];
    change(operands[place >> 1], place & 1 ? "y" : "x");
    log = "";
    try {
      console.log(unseen("apply")(distance, null, [operands[0], operands[1], operands[2].x, operands[2].y]), log);
      console.log(operands[0].dot(operands[1]), log);
    } catch (error) {
      console.log(error.name, log);
    }
  }
}
