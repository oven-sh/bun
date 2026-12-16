// STATISTIC: KnownHelperCalls = 1
// What the bundler's own helper lays: names that are listed, stored to without any effect, defined again and deleted.
var __defProp = Object.defineProperty;
var __returnValue = v => v;
function __exportSetter(name, newValue) {
  this[name] = __returnValue.bind(null, newValue);
}
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true,
      set: __exportSetter.bind(all, name),
    });
};
var shapes = {};
__export(shapes, {
  Point: () => Point,
  count: () => count,
  late: () => late,
  move: () => move,
});
class Point {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
  sum() {
    return this.x + this.y;
  }
}
var count = 0;
function move(point, by) {
  count++;
  return new Point(point.x + by, point.y);
}
var { Point: Made } = shapes;
const out = [];
try {
  out.push(shapes.late);
} catch (error) {
  out.push(error.constructor.name);
}
let late = "late";
let point = new Made(1, 2);
for (let i = 0; i < 50; i++) {
  point = shapes.move(point, i);
  out.length < 5 && out.push(point.sum(), point instanceof shapes.Point);
}
out.push(shapes.count, shapes.late, Object.keys(shapes).join());
shapes.count = "stored";
out.push(shapes.count);
const { get, set, enumerable, configurable } = Object.getOwnPropertyDescriptor(shapes, "count");
out.push(get(), set(9), set.length, enumerable, configurable, shapes.count);
out.push(...Object.entries({ ...shapes }).map(([name, value]) => name + ":" + typeof value));
Object.defineProperty(shapes, "count", { value: "defined" });
delete shapes.late;
out.push(shapes.count, "late" in shapes, Object.keys(shapes).join());
Object.assign(point, { x: 0.5 });
out.push(point.sum());
console.log(out.join(" "));
