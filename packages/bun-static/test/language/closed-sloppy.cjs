function attempt(f) {
  try {
    return f();
  } catch (error) {
    return error.name;
  }
}
function kind() {
  return typeof this;
}
function strictKind() {
  "use strict";
  return typeof this;
}
function Point(x) {
  if (!(this instanceof Point)) return new Point(x);
  this.x = x;
}
function join() {
  return Array.prototype.join.call(arguments);
}
function withDefault(a, b) {
  a = a || "default";
  b = "second";
  return join.apply(null, arguments);
}
function shifted(a, b) {
  Array.prototype.shift.call(arguments);
  return a + " " + b;
}
function stored(a) {
  var read = () => a;
  arguments[0] = "element";
  return read();
}
function probe(n) {
  var frozen = Object.freeze({ a: "a" + n }),
    list = Object.freeze(["b" + n]),
    key = "a".repeat(n);
  var fixed = {
    get b() {
      return 1;
    },
  };
  frozen.a = frozen[key] = frozen.c = list[0] = list[1] = fixed.b = key.c = "changed" + n;
  for (counter = 0, sum = 0; counter < 4; counter++) sum += counter;
  return [
    [kind(), kind.call(n), strictKind(), strictKind.call(n), Point(n).x],
    [withDefault(0), withDefault(n, n), withDefault(), shifted(1, 2, 3), stored(n), stored()],
    [frozen.a, list[0], list.length, fixed.b, delete frozen.a, delete { a: n }.a, delete n, sum],
    attempt(function () {
      "use strict";
      frozen.a = 1;
    }),
    (function self(k) {
      self = 0;
      return k ? k * arguments.callee(k - 1) : +(typeof self === "function");
    })(4),
  ].join("\n");
}
var early = probe(1);
console.log(early);
console.log(probe(process.argv.length - 1));
