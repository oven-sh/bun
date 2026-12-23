// A helper that links two constructor functions hands a prototype to another function, behind a test that it is no function.
function replace(prototype) {
  prototype.m = function () {
    return "replaced";
  };
}
function inherit(child, parent) {
  child.prototype = Object.create(parent.prototype);
  const prototype = child.prototype;
  if (typeof prototype === "object") replace(prototype);
}
function Base() {
  this.x = 1;
}
Base.prototype.m = function () {
  return 1;
};
function Derived() {
  Base.call(this);
}
inherit(Derived, Base);
console.log(new Derived().m());

function inherit2(child, parent) {
  child.prototype = Object.create(parent.prototype);
  const prototype = parent.prototype;
  if (typeof prototype !== "function") replace(prototype);
}
function Base2() {
  this.x = 1;
}
Base2.prototype.m = function () {
  return 1;
};
function Derived2() {
  Base2.call(this);
}
inherit2(Derived2, Base2);
console.log(new Derived2().m(), new Base2().m());
