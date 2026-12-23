// The constructor that a helper makes a prototype with stores `this`, `new.target` or itself, and a prototype is changed through that.
function replace(prototype) {
  prototype.m = function () {
    return "replaced";
  };
}
function inherit(child, parent) {
  function Surrogate() {
    this.self = this;
  }
  Surrogate.prototype = parent.prototype;
  child.prototype = new Surrogate();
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
replace(new Derived().self);
console.log(new Derived().m());

function inherit2(child, parent) {
  function Surrogate() {
    this.target = new.target;
  }
  Surrogate.prototype = parent.prototype;
  child.prototype = new Surrogate();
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
replace(new Derived2().target.prototype);
console.log(new Derived2().m(), new Base2().m());

function inherit3(child, parent) {
  const Surrogate = function Own() {
    this.own = Own;
  };
  Surrogate.prototype = parent.prototype;
  child.prototype = new Surrogate();
}
function Base3() {
  this.x = 1;
}
Base3.prototype.m = function () {
  return 1;
};
function Derived3() {
  Base3.call(this);
}
inherit3(Derived3, Base3);
replace(new Derived3().own.prototype);
console.log(new Derived3().m(), new Base3().m());
