// The stars of TypeScript in modules that a bundler has wrapped, with the helpers as the bundler prints them.
var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);
const out = [];
var require_colors = __commonJS(function (exports) {
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.Color = exports.mix = undefined;
  var Color;
  (function (Color) {
    Color[(Color["Red"] = 0)] = "Red";
    Color[(Color["Blue"] = 1)] = "Blue";
  })(Color || (exports.Color = Color = {}));
  exports.mix = (a, b) => Color[a] + Color[b];
  exports.count = 0;
  exports.default = "not handed on";
  out.push("colors");
});
var require_shapes = __commonJS(function (exports) {
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.mix = "hidden behind the first star";
  exports.Square = class Square {
    constructor(side) {
      this.side = side;
    }
    area() {
      return this.side * this.side;
    }
  };
  out.push("shapes");
});
var require_all = __commonJS(function (exports) {
  var __createBinding = exports && exports.__createBinding || (Object.create ? function(o, m, k, k2) {
    if (k2 === undefined)
      k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() {
        return m[k];
      } };
    }
    Object.defineProperty(o, k2, desc);
  } : function(o, m, k, k2) {
    if (k2 === undefined)
      k2 = k;
    o[k2] = m[k];
  });
  var __exportStar = exports && exports.__exportStar || function(m, exports2) {
    for (var p in m)
      if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports2, p))
        __createBinding(exports2, m, p);
  };
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.own = "own";
  __exportStar(require_colors(), exports);
  __exportStar(require_shapes(), exports);
  out.push("all");
});
var require_shown = __commonJS(function (exports) {
  var __createBinding = exports && exports.__createBinding || (Object.create ? function(o, m, k, k2) {
    if (k2 === undefined)
      k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() {
        return m[k];
      } };
    }
    Object.defineProperty(o, k2, desc);
  } : function(o, m, k, k2) {
    if (k2 === undefined)
      k2 = k;
    o[k2] = m[k];
  });
  var __exportStar = exports && exports.__exportStar || function(m, exports2) {
    for (var p in m)
      if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports2, p))
        __createBinding(exports2, m, p);
  };
  Object.defineProperty(exports, "__esModule", { value: true });
  __exportStar(require_all(), exports);
});
var require_handed = __commonJS(function (exports) {
  exports.__exportStar = (m, target) => (target.taken = Object.keys(m).join());
  var __exportStar = exports && exports.__exportStar || function(m, exports2) {
    exports2.taken = "wrong";
  };
  __exportStar({ a: 1, b: 2 }, exports);
});
var require_main = __commonJS(function (exports) {
  var all_1 = require_all();
  var total = 0;
  for (var i = 0; i < 100; i++) total += new all_1.Square(i).area() + all_1.mix(i % 2, 1).length;
  out.push(total, all_1.Color.Blue, all_1.own, all_1.count, "default" in all_1, typeof all_1.none);
});
require_main();
require_colors().count = 5;
const shown = require_shown();
out.push(Object.keys(shown).join(), shown.count, shown.own, shown === require_shown(), shown.mix(0, 1));
out.push(require_handed().taken);
console.log(out.join(" "));
