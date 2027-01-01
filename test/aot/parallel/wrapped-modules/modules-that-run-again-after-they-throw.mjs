// esbuild's wrapper runs a module again if it threw and somebody caught that: closures of the first run keep its variables.
var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
const kept = [];
let fails = 2;
var require_never_caught = __commonJS({ "never-caught.js"(exports) {
  var calls = 0;
  exports.next = function () { return ++calls; };
} });
var require_asks = __commonJS({ "asks.js"(exports, module) {
  var counter = require_never_caught();
  (function () {
    module.exports = { counted: () => counter.next() + require_never_caught().next() };
  })();
} });
var require_caught = __commonJS({ "caught.js"(exports) {
  var count = 0;
  const run = kept.length;
  exports.run = run;
  kept.push(() => [run, ++count]);
  require_below_caught();
  if (fails-- > 0) throw new Error("run " + run);
} });
var require_below_caught = __commonJS({ "below-caught.js"(exports) {
  var runs = kept.length;
  exports.get = () => runs++;
} });
var require_caught_once = __commonJS({ "caught-once.js"(exports) {
  var half = 1;
  kept.push(() => half++);
  throw new Error("always");
} });
var require_in_loop = __commonJS({ "in-loop.js"(exports) {
  var turn = kept.length;
  kept.push(() => turn);
  if (turn % 2 === 0) throw new Error("even");
  exports.turn = turn;
} });
console.log(require_asks().counted(), require_asks().counted());
const attempt = (run) => {
  try {
    return run();
  } catch (error) {
    return error.message;
  }
};
for (let i = 0; i < 4; i++) console.log(attempt(() => require_caught().run));
console.log(require_below_caught().get(), require_below_caught().get());
try {
  require_caught_once();
} catch (error) {
  console.log(error.message);
}
for (let i = 0; i < 3; i++) {
  try {
    console.log(require_in_loop().turn);
  } catch (error) {
    console.log(error.message);
  }
}
console.log(JSON.stringify(kept.map((read) => read())), JSON.stringify(kept.map((read) => read())));
