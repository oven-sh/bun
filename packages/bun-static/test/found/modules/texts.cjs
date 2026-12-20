module.exports = {};
const hide = text => text + " ".repeat(process.argv.length);
const cases = {
  namelessPrototype: () => Object.getPrototypeOf({ __proto__: function () {} }).name,
  declarationBehindValue() {
    "use strict";
    let count = 0;
    return [eval(hide("5; let x = count++;")), count];
  },
  functionOverVariable() {
    var f = 1;
    return [eval(hide("function f() {} typeof f")), typeof f];
  },
  variableOverLexical() {
    let x = 1;
    return [eval(hide("var x = 2")), x];
  },
  hiddenLexical() {
    for (let n of [1]) for (let n of [2]) return eval(hide("var [m] = [n]; m"));
  },
  nestedText() {
    var f = 1;
    return (eval(hide('eval("function f() {}")')), typeof f);
  },
  longPattern() {
    var a = 1;
    const inner = function () {
      return (eval(hide("var b, { p: a, q = () => { 0; } } = { p: 2 }")), a);
    };
    return [inner(), a];
  },
  comments() {
    var f = 1;
    eval(hide("var one = 1, /* a */ two = 2, // b\n three = 3; function /* c */ f() {}"));
    return [one, two, three, typeof f];
  },
  textInWith() {
    const o = { member: 1 };
    with (o) {
      eval(hide("'use strict'; var unseen = 1"));
      eval(hide("async function made() {}"));
      (function () {
        eval(hide("var member = 2"));
      })();
      return [typeof unseen, typeof made, eval(hide("member")), eval("member"), eval("typeof o")];
    }
  },
  namesThatAreNoMembers() {
    with (eval(hide("({ key: 1 })"))) {
      eval(hide("function A() {} var A; A.prototype = { constructor: A }"));
      return [typeof A, eval(hide("'use strict'; ({ key: function () { return this; } }).key.call()"))];
    }
  },
  textsThatAreNoBlocks() {
    with (eval(hide("({ key: 1 })"))) {
      eval(hide("async function f() { return 'key'; }\nvar v = key; function* g(key) {}"));
      const own = eval(hide("// bun:jsc\n'use strict'; class A {} var key = 2, hidden; `\\x41${key}`"));
      const self = eval(hide("'use strict'; key++; (function () { return typeof this; })()"));
      return [typeof f, typeof g, v, own, typeof hidden, self, key];
    }
  },
  numberFromHeir() {
    class Heir extends Object {
      constructor() {
        (() => super())();
        return 0;
      }
    }
    return new Heir();
  },
  deletion() {
    var x = 1;
    eval(hide("var { made } = { made: 1 }"));
    return [eval(hide("delete x")), x, made, delete made, typeof made];
  },
  insideOfWith() {
    with ({ a: 1, b: 2 }) {
      let b = 10;
      return eval(hide("a + b"));
    }
  },
  calleeBesideDefault: function (a = 1) {
    return typeof arguments.callee;
  },
};
for (const name in cases)
  try {
    console.log(name, cases[name]());
  } catch (error) {
    console.log(name, error.name);
  }
