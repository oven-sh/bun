function f() {
  return "outer";
}
function inBlock() {
  {
    function f() {
      return "inner";
    }
  }
  return f();
}
function inCase() {
  switch (0) {
    default:
      function f() {
        return "inner";
      }
  }
  return f();
}
console.log(inBlock(), inCase());
export = {};
