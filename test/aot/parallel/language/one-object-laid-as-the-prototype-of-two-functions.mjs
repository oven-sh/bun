function inherit(c, d, b) {
  function S() {}
  S.prototype = b.prototype;
  var shared = new S();
  c.prototype = shared;
  d.prototype = shared;
}
function A() {}
A.prototype.m = function () {
  return "parent";
};
function B() {}
function C() {}
inherit(B, C, A);
C.prototype.m = function () {
  return "shared";
};
console.log(new B().m());
