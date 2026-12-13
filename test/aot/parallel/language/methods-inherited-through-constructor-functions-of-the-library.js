// A method that a library class inherits from a constructor function is called out of an arrow.
// Flags: --aot-harden=proof-checks
const stream = require("node:stream");
console.log((() => stream.Readable.from(["a"]).readable)());

function Base() {
  this.own = 1;
}
Base.prototype.sum = function () {
  return this.own + this.other();
};
Base.prototype.other = function () {
  return 2;
};
function Derived() {
  Base.call(this);
}
Derived.prototype = Object.create(Base.prototype);
Derived.prototype.other = function () {
  return 3;
};
class Last extends Derived {
  other() {
    return super.other() + 1;
  }
}
for (const object of [new Base(), new Derived(), new Last()]) console.log((() => object.sum())());
