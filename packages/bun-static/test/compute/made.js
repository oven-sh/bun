const sum = new Function("o", "return " + ["a", "b"].map(key => `o.${key}`).join(" + "));
const counters = [1, 10].map(step => Function("step", "var n = 0\nreturn () => n += step")(step));
const render = Function.apply(null, ["o", "var t = '';with(o){t += a + b}return t"]);
const Point = new Function("/* bun:jsc */ return class { x = 1; *[Symbol.iterator]() { yield this.x } }")();
const facts = [
  sum instanceof Function,
  sum.constructor === Function,
  Function.name,
  Function.length,
  String(Function),
  counters[0](),
];

console.log(facts.join());
const o = { a: process.argv.length, b: 2 };
console.log(
  sum(o),
  render(o),
  counters[0](),
  counters[1](),
  [...new Point()].join(),
  sum.name,
  sum.length,
  String(sum),
);
try {
  sum(null);
} catch (error) {
  console.log(error.message);
}
