// The consumer of a generator method is copied under a handler that reads a variable of the caller.
class R {
  *items() {
    for (let i = 1; i <= 3; i++) yield i;
  }
  m(q) {
    let k;
    if (typeof q === "string") k = 1;
    else k = 2;
    let w = q + k;
    if (k === 1) {
      try {
        w = sum(this, x => x * 5);
        console.log(w);
      } catch (e) {
        return "c" + w;
      }
    }
    return w;
  }
}
function sum(r, f) {
  let s = 0;
  for (const x of r.items()) s += f(x);
  return s;
}
globalThis.R = R;
for (const [name, a] of [["m", "s"], ["m", 4], ["toString"]]) console.log(new R()[name](a));
R.prototype.items = 5;
for (const [name, a] of [["m", "s"], ["m", 4], ["toString"]]) console.log(new R()[name](a));
