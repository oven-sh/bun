// A store into a list happens whichever way the guess about the sum behind it goes.
// STATISTIC: SpeculativeBodies >= 1
const unseen = name => Reflect[process.argv[9] ?? name];
let steps = 0;
function f(out, v, a, b) {
  steps++;
  out[0] = a * b * b;
  out[1] = (v[1] + (b >> 1)) & v[2];
}
const out = [0.5, 0.5];
f(out, [1.5, 2.5, 7], 1.5, 2);
console.log(out.join());
unseen("apply")(f, null, [out, [1.5, 2.5, 7], 2.5, 2]);
console.log(out.join(), steps);
