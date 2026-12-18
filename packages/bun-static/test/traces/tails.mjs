const n = process.argv.length * 1500000;

const count = (k, sum) => (k ? count(k - 1, sum + 1) : sum);
const even = (k, o) => (k ? odd(k - 1, { steps: o.steps + 1 }) : o);
const odd = (k, o) => (k ? even(k - 1, o) : null);
function mixed(k, text, list, d, b) {
  list[k & 3] = k;
  return k ? mixed(k - 1, `x${k & 7}`, list, d + 0.5, !b) : text + d + b + list;
}
function fails(k, text) {
  if (k === 1) throw new Error(text);
  return k ? fails(k - 1, `at ${k}`) : 0;
}
const sometimes = k => (k % 1000 ? sometimes(k - 1) : k ? 1 + sometimes(k - 1) : 0);
const passing = (k, next) => (k ? passing(k - 1, v => next(v + 1)) : next(0));
const table = [k => (k ? table[k & 1](k - 1) : "first"), k => (k ? table[k & 1].call(null, k - 1) : "second")];
const never = k => 1 + (k ? never(k + 1) : 0);

function show(f) {
  try {
    console.log(f());
  } catch (error) {
    console.log(error.message);
  }
}
show(() => count(n, 0));
show(() => even(n, { steps: 0 }).steps);
show(() => mixed(n, "", [0, 0, 0, 0], 0, true));
show(() => fails(n, ""));
show(() => sometimes(n));
show(() => passing(n, v => v));
show(() => table[0](n));
show(() => never(n));
