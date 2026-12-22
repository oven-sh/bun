// A function or a class keeps the name that it gets from its variable, also where the variable is used only once.
const show = (label, value) => console.log(label, typeof value === "function" ? JSON.stringify(value.name) : value);
function arrow() {
  const held = () => {};
  return held;
}
function asyncArrow() {
  let held = async () => {};
  return held;
}
function expression() {
  const held = function () {};
  return held;
}
function generator() {
  const held = function* () {};
  return held;
}
function made() {
  const Model = class {};
  return Model;
}
function mixin(Base) {
  const Mixed = class extends Base {};
  return Mixed;
}
function readsItsName() {
  const Model = class {
    static shown = this.name;
  };
  return Model.shown;
}
function handedOn() {
  const first = () => {};
  const second = first;
  return second;
}
function inTests(flag) {
  const held = () => {};
  if (held) return held;
  return flag;
}
function thrown() {
  const held = () => {};
  throw held;
}
function either() {
  const held = () => {};
  return held ?? 1;
}
function inAnObject() {
  const run = () => {};
  return { go: run }.go;
}
function inAList() {
  const run = () => {};
  return [run][0];
}
function passed(take) {
  const handler = function () {};
  return take(handler);
}
function constructed() {
  const Outer = function () {
    this.by = new.target.name;
  };
  return new Outer().by;
}
function named() {
  const held = function own() {};
  return held;
}
function frame() {
  const inner = () => new Error("here").stack.includes("inner");
  return inner();
}
function shadowed() {
  {
    function inBlock() {}
    return inBlock;
  }
}
for (const make of [
  arrow,
  asyncArrow,
  expression,
  generator,
  made,
  readsItsName,
  handedOn,
  inTests,
  either,
  inAnObject,
  inAList,
  constructed,
  named,
  frame,
  shadowed,
])
  show(make.name, make());
show("mixin", mixin(class Base {}));
show(
  "passed",
  passed(value => value),
);
try {
  thrown();
} catch (value) {
  show("thrown", value);
}
{
  const Instance = class {};
  console.log(new Instance());
}
{
  const Failure = class extends Error {
    constructor(text) {
      super(text);
      this.name = new.target.name;
    }
  };
  console.log(String(new Failure("text")));
}
