// Built-in constructors that are called on an object, and other ways of old code.
function inherit(Child, Parent) {
  Child.prototype = Object.create(Parent.prototype, { constructor: { value: Child } });
  return Child;
}
const Ignores = inherit(function (text) {
  Error.call(this, text);
}, Error);
const Borrows = inherit(function (text) {
  this.message = RangeError.call(this, text).message;
}, RangeError);
const Replaces = inherit(function () {
  return Error.apply(this, arguments) || this;
}, Error);
const Table = inherit(function () {
  Map.call(this);
}, Map);
const Day = inherit(function () {
  this.made = Date.call(this);
}, Date);
const Pattern = inherit(function () {
  this.made = RegExp.call(this, "a");
}, RegExp);
const areNative = [setTimeout, Date, WeakMap, console.log].map(f => String(f).includes("[native code]"));
class Tree {
  children = [];
  toString() {
    return "(" + this.children.join(" ") + ")";
  }
}
// A file that was bundled before keeps its own helper, which runs a module once even if it throws.
var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);
const load = __commonJS((exports, module) => {
  exports.half = 1;
  throw new URIError();
});

const n = process.argv.length;
function attempt(f) {
  try {
    return f();
  } catch (error) {
    return error.name;
  }
}
console.log(String(new Ignores("a" + n)), Object.prototype.toString.call(new Ignores("a")), new Borrows("b").message);
console.log(
  new Replaces("c") instanceof Replaces,
  attempt(() => new Table().size),
  typeof new Day().made,
  new Pattern().made.source,
);
console.log(
  areNative.join(),
  new Buffer.from("d" + n).length,
  RegExp.multiline,
  attempt(() => [2n, BigInt(n)].sort((a, b) => a - b).length),
);
const tree = new Tree();
tree.children.push(n, tree, [tree]);
console.log(
  String(tree),
  attempt(() => load().half),
  attempt(() => load().half),
);
console.log("%s and %d%", "e", n, -0, process.stdin.fd);
await n;
queueMicrotask(() => console.log("job"));
process.nextTick(() => console.log("tick"));
await new Promise(resolve => setTimeout(resolve));
console.log(
  typeof process._eventsCount,
  attempt(() => Buffer.from("f" + n, "").length),
  attempt(() => new TextDecoder().decode([n])),
);
