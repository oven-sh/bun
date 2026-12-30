// A helper that links two constructor functions stores what is one of them on one way and something else on another.
const never = Math.random() > 2;
function other() {
  return "other";
}
function inherit(child, parent) {
  child.prototype = Object.create(parent.prototype);
  const first = never ? parent : other;
  child.prototype.y = never ? parent : first;
}
function Base() {
  this.x = 1;
}
function Derived() {
  Base.call(this);
}
inherit(Derived, Base);
console.log(new Derived().y());

function other2() {
  return "captured";
}
function inherit2(child, parent) {
  const value = never ? parent : other2;
  function Surrogate() {
    this.y = value;
  }
  Surrogate.prototype = parent.prototype;
  child.prototype = new Surrogate();
}
function Base2() {
  this.x = 1;
}
function Derived2() {
  Base2.call(this);
}
inherit2(Derived2, Base2);
console.log(new Derived2().y());

function inherit3(child, parent) {
  child.prototype = Object.create(parent.prototype);
  child.above = never ? parent : "stored";
}
function Base3() {
  this.x = 1;
}
function Derived3() {
  Base3.call(this);
}
inherit3(Derived3, Base3);
console.log(Derived3.above + 1);

function inherit4(child, parent) {
  child.prototype = Object.create(parent.prototype);
  Object.defineProperty(child.prototype, "y", { value: never ? parent : "defined" });
}
function Base4() {
  this.x = 1;
}
function Derived4() {
  Base4.call(this);
}
inherit4(Derived4, Base4);
Derived4.prototype.get = function () {
  return this.y;
};
console.log(typeof new Derived4().get());
