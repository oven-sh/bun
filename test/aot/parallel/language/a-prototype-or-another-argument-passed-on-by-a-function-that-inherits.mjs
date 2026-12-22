function patch(p) {
  p.m = function () {
    return "patched";
  };
}
function note(c, b, p) {
  c.parent = b;
  if (typeof p != "function") patch(p);
}
function A() {}
A.prototype.m = function () {
  return "first";
};
function B() {}
function C() {}
function inherit(c, b, z) {
  c.prototype = Object.create(b.prototype);
  note(c, b, z || b.prototype);
}
inherit(B, A);
console.log(new A().m(), new B().m());
