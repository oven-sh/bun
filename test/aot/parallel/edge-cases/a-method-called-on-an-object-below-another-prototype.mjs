function F() {}
F.prototype.set = function () {
  this.r = (this.r | 0) + 1;
};
class G {
  constructor() {
    this.a = 1;
  }
  set() {}
}
function mk() {
  return Object.create(F.prototype);
}
function rd(c, n) {
  var s = "";
  for (var i = 0; i < n; i++) {
    s += typeof c.a;
    c.set();
  }
  return s;
}
for (var n = 0; n < 3; n++) console.log(rd(mk(), n));
