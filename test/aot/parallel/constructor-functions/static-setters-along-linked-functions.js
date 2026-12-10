// A setter on a constructor function takes what is stored on a function below it, and what a helper copies from a function above it.
function Base() {
  this.x = 1;
}
function Derived() {
  Base.call(this);
}
Object.setPrototypeOf(Derived.prototype, Base.prototype);
Object.setPrototypeOf(Derived, Base);
Object.defineProperty(Base, "handler", {
  set(handler) {
    console.log(handler());
  },
});
Derived.handler = () => "inherited";

function inherit(child, parent) {
  for (const key in parent) child[key] = parent[key];
  child.prototype = Object.create(parent.prototype);
}
function Base2() {
  this.x = 1;
}
function Derived2() {
  Base2.call(this);
}
const options = { depth: 1 };
Base2.options = options;
Object.defineProperty(Derived2, "options", {
  set(value) {
    value.depth = "copied";
  },
});
inherit(Derived2, Base2);
console.log(options.depth + 1);
