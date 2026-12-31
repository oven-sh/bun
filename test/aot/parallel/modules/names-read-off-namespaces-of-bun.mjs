// Names that are read off a namespace object of Bun's bundler, which is no more than such reads need.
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
const out = [];
const attempt = read => {
  try {
    out.push(String(read()));
  } catch (error) {
    out.push(error.constructor.name);
  }
};
attempt(readEarly);
var early = {};
__export(early, { value: () => value });
var value = 1;
function readEarly() {
  return early.value;
}
attempt(readEarly);
value = 2;
attempt(readEarly);
var shapes = {};
__export(shapes, { Point: () => Point, late: () => late, scale: () => scale, unread: () => unread });
attempt(() => shapes.late);
class Point {
  constructor(x) {
    this.x = x;
  }
}
function scale(x) {
  return x * 2;
}
function unread() {}
let late = "late";
attempt(() => shapes.late);
const read = shapes.scale;
let sum = 0;
for (let i = 0; i < 100; i++) sum += read(new shapes.Point(i).x) + (0, shapes.scale)(i);
out.push(sum, shapes.missing);
var called = {};
__export(called, { who: () => who });
function who() {
  return Object.keys(this).join();
}
out.push(called.who());
var taken = {};
__export(taken, { first: () => first, second: () => second });
var first = 1;
var second = 2;
var { first: one, ...rest } = taken;
out.push(one, JSON.stringify(rest));
console.log(out.join(" "));
