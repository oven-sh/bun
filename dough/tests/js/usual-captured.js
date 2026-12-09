class Bag {
  xs = [0.5, 1.5, 2.5];
  each(f) {
    for (let i = 0; i < this.xs.length; i++) f(this.xs[i], i);
  }
}
function often(name, run, a, b) {
  let r;
  for (let i = 0; i < 3000; i++) r = run(a, b);
  console.log(name, r);
}
const bag = new Bag();
often("a large scope", (b, more) => { let s = 0; b.each((x, i) => { s += x * i + b.xs.length + more; }); return s; }, bag, 0);
often("a small one", at => { let n = 0; bag.each((x, i) => { n++; if (i === at) n = 0; }); return n; }, -1, 0);
often("none", () => bag.each(x => x), 0, 0);
