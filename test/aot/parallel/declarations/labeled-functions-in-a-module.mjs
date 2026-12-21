// A module is strict code, but Bun declares a labeled function in the scope around its label all the same.
// A directive or a class ends it with its statement, and no block of a module hands it on.
import "node:fs";

const read = f => {
  try {
    const value = f();
    return typeof value === "function" ? value() : typeof value;
  } catch (error) {
    return error.name;
  }
};

console.log("called above", read(() => atTheTop));
label: function atTheTop() { return "at the top"; }
one: two: function behindTwoLabels() { return "behind two labels"; }
console.log(atTheTop(), behindTwoLabels(), atTheTop.name);

var declaredBefore;
label: function declaredBefore() { return "beside a var"; }
label: function assignedAfter() { return "the function"; }
var assignedAfter = () => "the var";
console.log(declaredBefore(), assignedAfter());

{
  label: function inABlock() { return "in a block"; }
  console.log(inABlock());
}
console.log("behind the block", read(() => inABlock));

(function () {
  label: function inAFunction(depth) { return depth ? inAFunction(depth - 1) : "in a function"; }
  console.log(inAFunction(2));
  switch (1) {
    case 1:
      label: function inASwitch() { return "in a switch"; }
  }
  console.log("behind the switch", read(() => inASwitch));
})();

(parameter => {
  label: function parameter() { return "over a parameter"; }
  console.log(parameter());
})(() => "the parameter");

const kept = [];
for (let turn = 0; turn < 3; turn++) {
  label: function ofATurn() { return turn; }
  kept.push(ofATurn);
}
console.log(kept.map(f => f()).join());

(function () {
  "use strict";
  label: function underADirective() {}
  console.log("under a directive", read(() => underADirective));
})();

class Holder {
  method() {
    label: function inAClass() {}
    return read(() => inAClass);
  }
}
console.log("in a class", new Holder().method());
