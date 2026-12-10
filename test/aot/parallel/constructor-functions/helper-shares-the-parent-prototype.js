// A helper that links two constructor functions also gives the parent's prototype to a function that it does not construct.
function Alias() {}
function inherit(child, parent) {
  child.prototype = Object.create(parent.prototype);
  Alias.prototype = parent.prototype;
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
console.log(new Derived().x);
console.log(new Alias().m());
