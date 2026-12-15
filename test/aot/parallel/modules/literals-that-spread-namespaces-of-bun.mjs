// Namespaces of the bundler that nothing but literals take apart: the literals hold what the variables hold then.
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
  move: () => move,
  kind: () => kind,
});
class Point {
  constructor(x) {
    this.x = x;
  }
}
var count = 0;
function move(point) {
  count++;
  return new Point(point.x + 1);
}
var kind = "shape";
var later = {};
__export(later, {
  kind: () => kind2,
  late: () => late,
});
var kind2 = "later";
const out = [];
const all = () => ({ first: 1, ...shapes, ...later, count: "own" });
try {
  out.push(all());
} catch (error) {
  out.push(error.constructor.name);
}
let late = "late";
const one = all();
out.push(Object.keys(one).join(), one.kind, one.late, one.count, one.Point === Point, one.move === move);
const two = { ...shapes };
let point = new two.Point(1);
for (let i = 0; i < 40; i++) point = two.move(point);
out.push(point.x, two.count, { ...shapes }.count, shapes.count, JSON.stringify({ ...shapes, ...later }));
const { get, set, value, writable, enumerable, configurable } = Object.getOwnPropertyDescriptor(two, "count");
out.push(get, set, value, writable, enumerable, configurable);
two.count = "stored";
late = "changed";
out.push(two.count, one.late, all().late, Object.entries({ ...later, kind: "mine" }).join(";"));
console.log(out.join(" "));
