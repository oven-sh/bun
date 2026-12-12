// The parts of an evaluated text are changed through a read whose result the build does not know.
function outOfObject(key) {
  var x = 5;
  var parts = ["1"];
  var sections = { body: parts };
  sections[key].push(key.length, "x");
  return eval("(function () { return " + parts.join("+") + "; })")();
}
console.log(outOfObject(Buffer.from("body").toString()));

function outOfArray(index) {
  var x = 5;
  var parts = ["1"];
  var sections = [parts];
  sections[index][0] = "x+" + index;
  return eval("(function () { return " + parts[0] + "; })")();
}
console.log(outOfArray(process.argv.length - 2));

Object.defineProperty(Array.prototype, "last", {
  get() {
    return this[this.length - 1];
  },
});
function throughGetter(addend) {
  var x = 5;
  var parts = ["1"];
  [parts].last.push("x", addend);
  return eval("(function () { return " + parts.join("+") + "; })")();
}
console.log(throughGetter(process.argv.length));

// The getter runs ahead of the arguments of the call.
Object.defineProperty(Array.prototype, "grow", {
  get() {
    this.push("x");
    return Number;
  },
});
function aheadOfArguments(key) {
  var x = 5;
  var parts = ["1"];
  var count;
  parts[key]((count = parts.length));
  return eval("(function () { return x + " + count + "; })")();
}
console.log(aheadOfArguments(Buffer.from("grow").toString()));

function aheadOfArgumentsOfKnownName() {
  var x = 5;
  var parts = ["1"];
  var count;
  parts.grow((count = parts.length));
  return eval("(function () { return x + " + count + "; })")();
}
console.log(aheadOfArgumentsOfKnownName());
