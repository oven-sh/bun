// RUN: lower
// STATISTIC: KnownHelperCalls = 1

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
__export(shapes, { Point: () => Point, area: () => area });
class Point {
  constructor(x) {
    this.x = x;
  }
}
var area = 4;
var { Point: Made } = shapes;
console.log(new Made(3).x + shapes.area);
