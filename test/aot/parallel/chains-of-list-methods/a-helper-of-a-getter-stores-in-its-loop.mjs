// STATISTIC: CallbackChainsFused >= 1
// The callback of reduce reads a getter whose helper stores into a variable of the file in some turns of its loop.
let seen = 0;
function climb(n, bound, step) {
  let s = 0;
  while (s < n) {
    if (s > bound) seen = s;
    s += step;
  }
  return s;
}
class P {
  constructor(n) {
    this.n = n;
  }
  get t() {
    return climb(this.n, 9, 0.5);
  }
}
function main(n) {
  const list = [];
  for (let i = 0; i < n; i++) list.push(i);
  const p = new P(n);
  return list.reduce((a, b) => a + p.t, 0);
}
for (const n of [process.argv.length, 20]) console.log(main(n), seen);
console.log(main(4));
