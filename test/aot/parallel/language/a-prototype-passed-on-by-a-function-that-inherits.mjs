function patch(p) {
  p.m = function () {
    return "patched";
  };
}
function note(c, b, p) {
  c.parent = b;
  if (typeof p != "function") patch(p);
}
function inherit(c, b) {
  c.prototype = Object.create(b.prototype);
  note(c, b, b.prototype);
}
function A() {}
A.prototype.m = function () {
  return "first";
};
function B() {}
inherit(B, A);
console.log(new A().m());
