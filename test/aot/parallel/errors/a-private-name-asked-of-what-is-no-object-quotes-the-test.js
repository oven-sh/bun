// `#name in value` of a value that is no object: the message quotes the test, for every kind of private name, whatever the right operand is and whatever else the function holds.
function tell(label, run) {
  try {
    console.log(label + ": " + run());
  } catch (error) {
    console.log(label + ": " + error.constructor.name + ": " + error.message);
  }
}
function missingAsyncResourceError() {
  return new Error("not reached");
}
function pass(value) {
  return value;
}
class Kinds {
  #field = 1;
  #method() {}
  get #getter() { return 1; }
  static #staticField = 1;
  static #staticMethod() {}
  field() { if (!(#field in this)) throw missingAsyncResourceError(); return true; }
  method() { if (!(#method in this)) throw missingAsyncResourceError(); return true; }
  getter() { if (!(#getter in this)) throw missingAsyncResourceError(); return true; }
  staticField() { if (!(#staticField in this)) throw missingAsyncResourceError(); return true; }
  staticMethod() { if (!(#staticMethod in this)) throw missingAsyncResourceError(); return true; }
  static ofName(value) { return #field in value; }
  static ofNameWithIn(instance) { return #field in instance; }
  static ofMember(holder) { return #field in holder.held; }
  static ofMemberWithIn(holder) { return #field in holder.inner; }
  static ofCall(value) { return #field in pass(value); }
  static ofElement(list, index) { return #field in list[index]; }
  static ofConditional(value) { return #field in (value ? value : 0); }
  static afterStatement(value) { pass(value); return #method in value; }
  static inCondition(value) { return #method in value ? "has" : "has not"; }
  static twice(value) { return [#field in new Kinds(), #field in value]; }
  static methodOfName(value) { return #method in value; }
  static staticFieldOfName(value) { return #staticField in value; }
  static staticMethodOfName(value) { return #staticMethod in value; }
  // The test is the operand of something else that quotes itself.
  static called(value) { return (#field in value)(); }
  static memberOfTest(value) { return (#method in value).held; }
  static testAsKey(list, value) { return list[#staticField in value].held; }
  static tagged(value) { return (#field in value)`text`; }
  static inBranch(other, value) { return (other ? other : #method in value).held; }
  calledOfThis() { return (#field in this)(); }
  memberOfTestOfThis() { return (#staticField in this).held; }
  static memberOfTestOfText() { return (#method in "text").held; }
}
const values = [7, "text", null, undefined, true, Symbol("described"), 5n];
for (const name of ["field", "method", "getter", "staticField", "staticMethod"]) {
  for (const value of values) tell(name + " of this, " + String(value), () => Kinds.prototype[name].call(value));
}
for (const name of ["ofName", "ofNameWithIn", "ofCall", "ofConditional", "afterStatement", "inCondition", "twice", "methodOfName", "staticFieldOfName", "staticMethodOfName"]) {
  for (const value of values) tell(name + ", " + String(value), () => Kinds[name](value));
}
for (const value of values) {
  tell("ofMember, " + String(value), () => Kinds.ofMember({ held: value }));
  tell("ofMemberWithIn, " + String(value), () => Kinds.ofMemberWithIn({ inner: value }));
  tell("ofElement, " + String(value), () => Kinds.ofElement([value], 0));
}
for (const value of values) {
  for (const name of ["called", "memberOfTest", "tagged"]) tell(name + ", " + String(value), () => Kinds[name](value));
  tell("testAsKey, " + String(value), () => Kinds.testAsKey([], value));
  tell("inBranch, " + String(value), () => Kinds.inBranch(0, value));
  for (const name of ["calledOfThis", "memberOfTestOfThis"]) tell(name + ", " + String(value), () => Kinds.prototype[name].call(value));
}
tell("memberOfTestOfText", () => Kinds.memberOfTestOfText());
// The tests still answer for objects.
tell("an instance", () => [Kinds.ofName(new Kinds()), Kinds.methodOfName(new Kinds()), Kinds.staticFieldOfName(Kinds), Kinds.staticMethodOfName(Kinds)]);
tell("another object", () => [Kinds.ofName({}), Kinds.methodOfName({}), Kinds.staticFieldOfName({}), Kinds.staticMethodOfName({})]);
// Text that the program evaluates is compiled when it runs.
const evaluated = (0, eval)("(class { #field = 1; static has(value) { if (!(#field in value)) throw missingAsyncResourceError(); return true; } })");
for (const value of values) tell("evaluated, " + String(value), () => evaluated.has(value));
// A getter of the library that starts with such a test.
const { Dir } = require("node:fs");
for (const value of values) tell("Dir.prototype.path, " + String(value), () => Reflect.get(Dir.prototype, "path", value));
tell("Dir.prototype.path, another object", () => Reflect.get(Dir.prototype, "path", {}));
