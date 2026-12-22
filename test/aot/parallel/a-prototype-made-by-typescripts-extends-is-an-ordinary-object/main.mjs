// TypeScript's __extends makes a subclass's prototype by calling new on a function that borrows the parent's prototype.
// Such a prototype is an ordinary object: it doesn't get the fields of the classes above.
// COUNTER: DynamicSubclassInstances <= 0
function __extends(d, b) {
  Object.setPrototypeOf(d, b);
  function __() {
    this.constructor = d;
  }
  d.prototype = ((__.prototype = b.prototype), new __());
}
var Base = (function () {
  function Base(name) {
    this.name = name;
    this.parts = [];
  }
  Base.prototype.reset = function () {
    this.done = false;
    this.kept = false;
  };
  return Base;
})();
var Group = (function (_super) {
  __extends(Group, _super);
  function Group(name, children) {
    var _this = _super.call(this, name) || this;
    _this.children = children;
    return _this;
  }
  Group.prototype.count = function () {
    return this.children.length;
  };
  return Group;
})(Base);
var Nested = (function (_super) {
  __extends(Nested, _super);
  function Nested(name, children, path) {
    var _this = _super.call(this, name, children) || this;
    _this.path = path;
    return _this;
  }
  Nested.prototype.count = function () {
    return _super.prototype.count.call(this) + 1;
  };
  return Nested;
})(Group);
var Equals = (function (_super) {
  __extends(Equals, _super);
  function Equals() {
    return (_super !== null && _super.apply(this, arguments)) || this;
  }
  Equals.prototype.count = function () {
    return 0;
  };
  return Equals;
})(Base);
globalThis.countOpen = list => {
  let open = 0;
  for (let i = 0; i < list.length; i++) {
    const part = list[i];
    if (!part.done) open++;
    if (!part.kept) open += 10;
    open += part.count() * 100;
  }
  return open;
};
const list = [
  new Equals("a"),
  new Nested("b", [1, 2], "x"),
  new Group("c", [1]),
  new Equals("d"),
  new Nested("e", [], "y"),
];
console.log(globalThis.countOpen(list));
for (const part of list) part.reset();
list[1].done = true;
list[3].kept = true;
console.log(globalThis.countOpen(list), list.map(part => Object.keys(part).join()).join(" "));
for (const type of [Nested, Group, Equals]) {
  const prototype = type.prototype;
  console.log(
    Object.keys(prototype).join(),
    prototype.constructor === type,
    "done" in prototype,
    "name" in prototype,
    Object.getPrototypeOf(prototype) === Object.getPrototypeOf(type).prototype,
  );
}
Group.prototype.done = true;
console.log(globalThis.countOpen([new Nested("f", [], "z"), new Group("g", []), new Equals("h")]));
Object.defineProperty(Base.prototype, "kept", {
  get() {
    return this.name === "i";
  },
  configurable: true,
});
console.log(globalThis.countOpen([new Nested("i", [], "z"), new Group("j", []), new Equals("i")]));
function Borrower(name) {
  this.borrowed = name;
}
Borrower.prototype = Nested.prototype;
for (let i = 0; i < 3; i++) {
  const made = new Borrower(i);
  console.log(made instanceof Nested, Object.keys(made).join(), made.done);
}
