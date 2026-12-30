// An instance that has become a prototype is stored into under a computed key, through a name that its constructor left behind.
const key = "_q".slice(Math.random() > 2 ? 0 : 1);
function Base() {
  this.x = 1;
  this.self = this;
}
function Derived() {
  this.y = 1;
}
Derived.prototype = new Base();
Derived.prototype.self[key] = 5;
console.log(new Derived().q);

let last;
function remember() {
  last = this;
}
function Root() {
  this.w = 1;
}
function Base2() {
  this.x = 1;
  remember.call(this);
}
Base2.prototype = Object.create(Root.prototype);
function Derived2() {
  this.y = 1;
}
Derived2.prototype = new Base2();
last[key] = 6;
console.log(new Derived2().q);
