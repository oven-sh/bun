class Base {
  name() {
    return "base";
  }
}
class Secret extends Base {
  #value = process.argv.length;
  field = eval("new.target");
  constructor() {
    const early = eval("1 + " + 1);
    eval("super()");
    console.log(early, eval("new.target") === Secret, eval("const a = this.#value; a + super.name()"), this.field);
  }
}
new Secret();
function sloppy(a) {
  var b = 1;
  eval(["var b = arguments[0] + 010", "undeclared = typeof this"].join(";"));
  return [b, undeclared];
}
function strict(code) {
  "use strict";
  return eval(code);
}
console.log(sloppy(1), strict("[arguments[1], typeof this].join()", 2), eval("req" + "uire")("path").sep);

// What sloppy text declares stays in the function.
function includes(text) {
  eval(text);
  for (const turn of [1]) {
    function inBlock() {}
    eval("turn");
  }
  counter += arguments.length;
  return [counter, next(), eval("counter"), typeof absent, typeof inBlock];
}
console.log(includes("var unused, counter = 1; function next() { return ++counter; }"), typeof counter);
