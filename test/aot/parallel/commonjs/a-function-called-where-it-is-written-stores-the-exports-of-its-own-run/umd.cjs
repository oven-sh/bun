(function (root, factory) {
  if (typeof define === "function" && define.amd) define([], factory);
  else if (typeof module === "object" && module && module["exports"]) module["exports"] = factory();
  else (root.lib = root.lib || {}).Point = factory();
  if (++globalThis.runs === 1) {
    globalThis.readModule = function () {
      return module;
    };
    globalThis.readExports = () => module.exports;
    throw new Error("the first run");
  }
})(this, function () {
  function Point(x) {
    this.x = x;
  }
  Point.run = globalThis.runs;
  Point.prototype.add = function (other) {
    return new Point(this.x + other.x);
  };
  return Point;
});
