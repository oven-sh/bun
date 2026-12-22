class I {}
class W {
  get k() {
    this.j = 0;
  }
}
function f(x) {
  const y = { k: x.k };
  x = { k: 0, i: y };
  return x.k !== 0;
}
f(new W());
f(new W());
f(new I());
console.log(Object.create(I).k);
