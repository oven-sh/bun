// Under: --aot-harden=proof-checks: the build was refused (EffectsNotCounted). The effects of m were held against those that it has on its own literal, and it is never called on that
let n = 0;
const other = {
  set v(x) {
    n += x + 1;
  },
};
const functions = [
  {
    m(a) {
      this.v = a;
    },
  }.m,
];
function run(f, turns) {
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    f.call(other, i);
    sum += n;
  }
  return sum;
}
for (const f of functions) console.log(run(f, 6), n);
