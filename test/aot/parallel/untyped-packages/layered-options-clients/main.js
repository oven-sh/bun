// An untyped package and a program of it (clients): options laid over defaults: copies made in place, getters, symbols, missing and null, order of keys, sealed ones, plugins that add their own
const lib = require("./index.js");
function say() {
  console.log(Array.prototype.join.call(arguments, " "));
}
var C = lib.Client;
class Sub extends C {
  constructor(u, e) {
    super({ timeout: 5, ...u }, e);
    this.sub = { ...this.settings, sub: this.id };
  }
}
var list = [new C(), new Sub({ host: "h" })];
for (var i = 0; i < 14; i++) {
  if (i === 4) C.defaults.timeout = 99;
  if (i === 7) C.defaults.region = "eu";
  if (i === 9) Object.defineProperty(C.defaults, "port", { value: 1, writable: false, enumerable: true });
  var c = list[i % list.length],
    d,
    r;
  try {
    d = c.with(i % 3 === 0 ? { secure: true } : i % 3 === 1 ? { port: i } : { ["k" + i]: i, timeout: undefined });
    list.push(d);
    r = d.json();
  } catch (e) {
    r = e.name + " " + e.message.slice(0, 40);
  }
  say(
    i,
    r,
    d.options.url,
    d.options.timeout,
    JSON.stringify(d.settings),
    JSON.stringify(d.sub),
    lib.order(d.options),
    d instanceof Sub,
  );
}
var f = Object.assign(Object.freeze({ a: 1 })),
  t;
try {
  t = Object.assign(f, { a: 2 });
} catch (e) {
  t = e.name;
}
say(
  t,
  JSON.stringify(Object.assign([1, 2, 3], [9], { length: 2 })),
  Object.assign(5, { x: 1 }).x,
  JSON.stringify(Object.assign({}, "ab", null, [7])),
  JSON.stringify({ ..."cd", ...null, ...[8], z: { ...{ q: 1 }, q: 2 } }),
);
