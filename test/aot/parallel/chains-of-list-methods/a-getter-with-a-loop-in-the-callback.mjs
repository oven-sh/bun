// STATISTIC: CallbackChainsFused >= 1
// The callback of reduce reads a getter whose loop is walked more than once.
class P {
  constructor(n) {
    this.n = n;
  }
  get t() {
    let s = 0;
    while (s < this.n) s += 0.5;
    return s;
  }
}
function main(n) {
  const list = [];
  for (let i = 0; i < n; i++) list.push(i);
  const p = new P(n);
  return list.reduce((a, b) => a + p.t, 0);
}
for (const n of [process.argv.length, 20]) console.log(main(n));
console.log(main(4));
