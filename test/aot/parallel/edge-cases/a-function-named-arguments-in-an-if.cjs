function declared(x) {
  if (x) function arguments() {}
  var arguments;
  return typeof arguments;
}
function declaredFirst(x) {
  var arguments;
  if (x);
  else function arguments() {}
  return typeof arguments;
}
function assigned(x) {
  const before = arguments.length;
  if (x) function arguments() {}
  var arguments = 5;
  return before + arguments;
}
function evaluated(x) {
  if (x) function arguments() {}
  var arguments;
  return eval("typeof arguments");
}
function besideParameters(x, outer = () => arguments) {
  if (x) function arguments() {}
  var arguments;
  return typeof arguments + typeof outer();
}
function inBlock(x = 1) {
  if (x) {
    function arguments() {}
  }
  var arguments;
  return typeof arguments;
}
console.log(declared(0), declared(1), declaredFirst(0), declaredFirst(1));
console.log(assigned(1), evaluated(0), evaluated(1));
console.log(besideParameters(0), besideParameters(1), inBlock(0), inBlock());
