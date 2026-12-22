// The initializer in the head of a for-in loop changes the text that is evaluated.
function make() {
  var name = "before";
  for (var name = ("after") in {});
  return eval("(function () { return '" + name + "'; })");
}
console.log(make()());
module.exports = make;
