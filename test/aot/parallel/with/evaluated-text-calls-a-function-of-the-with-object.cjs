// A bare call in the text of a direct eval that finds its callee on the object of a `with` around it has that object as `this`.
const object = {
  getThis() {
    return this;
  },
  strictThis() {
    "use strict";
    return this;
  },
};
function textInBlock(o) {
  with (o) {
    return [eval("getThis()") === o, eval("strictThis()") === o, eval("(() => getThis())()") === o, eval("(function () { return getThis(); })()") === o];
  }
}
function textInArrow(o) {
  with (o) {
    return (() => eval("getThis()"))() === o;
  }
}
function strictTextUnderWith(o) {
  with (o) {
    return (function () {
      "use strict";
      return eval("getThis()");
    })() === o;
  }
}
function builtinOfWithObject(list) {
  with (list) {
    return eval("join('-')");
  }
}
console.log(textInBlock(object), textInArrow(object), strictTextUnderWith(object), builtinOfWithObject([1, 2, 3]));
