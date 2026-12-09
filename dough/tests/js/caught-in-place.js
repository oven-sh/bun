const fails = s => { throw new Error(s); }, same = s => s;
function recovers(s) {
  try {
    s = fails(s);
  } catch {
    s = same(s);
  }
  return s;
}
function keeps(n) {
  let r = n;
  try {
    r = n & 1 ? fails("odd") : same(n + 1);
  } catch {}
  return r;
}
let wrong = 0, sum = 0;
for (let i = 0; i < 20000; i++) {
  if (recovers("abc") !== "abc") wrong++;
  sum += keeps(i);
}
console.log(wrong, sum);
