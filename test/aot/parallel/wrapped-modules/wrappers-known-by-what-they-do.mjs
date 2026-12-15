// Functions that wrap modules in forms of their own: rolldown's newer one, webpack's for joined modules, a shortened one of esbuild's, and one that nobody writes.
const log = [];
var rolldown = (cb, mod) => () => (mod || (cb((mod = { exports: {} }).exports, mod, mod.exports), cb = null), mod.exports);
var webpack = (body) => {
  var mod;
  return () => {
    if (body) {
      var fn = body;
      body = 0;
      mod = { exports: {} };
      fn.call(mod.exports, mod, mod.exports);
    }
    return mod.exports;
  };
};
var esbuild = (cb, mod) => () => {
  try {
    return mod || cb((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var own = function (run) {
  let held = null;
  return function () {
    if (held === null) {
      held = { exports: {} };
      run(held.exports, held);
    }
    return held.exports;
  };
};
var lazily = (fn, res) => () => (fn && (res = fn(fn = 0)), res);
var require_helped = rolldown(function (exports, module, this$1) {
  var count = 0;
  class Shape {
    constructor(size) { this.size = size; }
    area() { return this.size * this.size + count++; }
  }
  exports.Shape = Shape;
  exports.isSame = this$1 === exports;
  exports.helper = (this$1 && this$1.helper) || "made here";
});
var require_plain = rolldown(function (exports, module) {
  const { Shape } = require_helped();
  module.exports = class Cube extends Shape {
    volume() { return this.area() * this.size; }
  };
});
var require_joined = webpack(function (module, exports) {
  var total = 0;
  exports.add = (x) => (total += x);
  module.exports.ring = () => require_ring().answer;
});
var require_ring = webpack(function (module, exports) {
  var joined = require_joined();
  exports.early = typeof joined.add;
  module.exports.answer = joined.add(5);
});
var require_short = esbuild(function (exports) {
  let runs = 0;
  exports.next = () => ++runs;
});
var require_named = own(function (exports, module) {
  exports.before = Object.keys(require_after()).join();
  module.exports.after = 1;
});
var require_after = own(function (exports) {
  exports.seen = Object.keys(require_named()).join();
});
var value;
var init_value = lazily(() => {
  value = require_short().next() + 10;
  log.push("value");
});
var Cube = require_plain();
console.log(new Cube(3).volume(), new Cube(2).volume(), require_helped().isSame, require_helped().helper);
console.log(require_joined().ring(), require_joined().add(1), require_ring().early);
init_value();
init_value();
console.log(value, require_short().next(), log.join());
console.log(JSON.stringify(require_named()), JSON.stringify(require_after()));
