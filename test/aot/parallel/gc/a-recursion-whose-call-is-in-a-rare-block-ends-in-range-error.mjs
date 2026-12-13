// A recursion whose only call stands in a rare block ends in RangeError.
class N {
  cache = null;
  other = 0;
}
const o = new N();
function fill(o, n) {
  for (let k = 0; k < n; k++) {
    if (o.cache === null) o.cache = fill(o, n) + 1;
  }
  return n;
}
function count(o, n) {
  for (let k = 0; k < 2; k++) {
    if (o.cache === null) o.cache = count(o, n + 1);
  }
  return n;
}
function store(o, v, n) {
  for (let k = 0; k < n; k++) {
    if (o.cache === null) {
      o.other = v;
      o.cache = store(o, v, n);
    }
  }
  return v;
}
function named(o, s, n) {
  for (let k = 0; k < n; k++) {
    if (o.cache === null) o.cache = named(o, "a text that is made at its first use", n);
  }
  return s;
}
let bad = 0;
for (const t of [
  () => fill(o, process.argv.length),
  () => count(o, process.argv.length),
  () => store(o, {}, process.argv.length),
  () => named(o, process.argv[0], process.argv.length),
])
  for (let r = 0; r < 3; r++) {
    try {
      t();
      bad++;
    } catch (e) {
      if (!(e instanceof RangeError)) bad++;
    }
  }
console.log(bad ? "BAD" : "ok");
