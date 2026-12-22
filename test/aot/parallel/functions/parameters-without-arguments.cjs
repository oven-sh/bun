const out = [];
const tell = f => {
  try {
    out.push(String(f()));
  } catch (error) {
    out.push(error.constructor.name + " " + error.message.split("\n")[0]);
  }
};
(function (window, undefined, process) {
  tell(() => [typeof window, window === globalThis, undefined, typeof process, process === void 0]);
  tell(() => process.env);
  tell(() => process("x"));
  tell(() => new process());
  tell(() => ({ process, undefined }).process);
  tell(() => (typeof process !== "undefined" && process.versions ? "node" : "none"));
})(globalThis);
((a, b = 3, ...c) => tell(() => [a, b, c.length]))();
(function (a, b) {
  b = 4;
  tell(() => [a, b]);
})(1);
(function (a, b) {
  tell(() => [arguments.length, a, b]);
  arguments[1] = 5;
  tell(() => b);
})(1);
(function (a, b) {
  var b;
  tell(() => [a, b]);
})(1);
(function (a, b) {
  function b() {}
  tell(() => typeof b);
})(1);
(function (a, b) {
  tell(() => eval("b = 2, b"));
  tell(() => b);
})(1);
(function again(a, b) {
  tell(() => [a, b]);
  if (a < 2) again(a + 1, "passed");
})(1);
(function (a, b) {
  tell(() => [a, b]);
})(...[1, 2]);
(function (a, b) {
  tell(() => b);
}).call(null, 1, 2);
(function (a, b) {
  tell(() => b);
}).apply(null, [1, 2]);
new (function (a, b) {
  tell(() => b);
})(1, 2);
(function (a, b) {
  for (b of [1]);
  tell(() => b);
})(1);
(function (a, { b } = {}) {
  tell(() => b);
})(1);
(function (a, b) {
  with ({ b: "with" }) {
    tell(() => b);
  }
  tell(() => b);
})(1);
(function (a, b) {
  tell(() => delete b);
  tell(() => b);
})(1);
(async function (a, b) {
  tell(() => b);
})(1);
const iterator = (function* (a, b) {
  yield b;
})(1);
tell(() => iterator.next().value);
(function (a, b) {
  tell(() => [b?.x, b ?? "default", `${b}`, !b, b + 1]);
})(1);
for (let i = 0; i < 2; i++)
  (function (a, b) {
    tell(() => [a, b, i]);
  })(i);
(0,
function (a, b) {
  tell(() => b);
})(1);
(function (require, module, exports) {
  tell(() => [typeof require, typeof module, typeof exports]);
  if (typeof require === "function") tell(() => require("fs").readFileSync);
})();
console.log(out.join("\n"));
