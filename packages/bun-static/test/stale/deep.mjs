// There are dead words in more frames than a collection looks at.
let last;
const tests = [o => o.n & 1, o => o.n & 2, o => o.n & 4];
const make = n => ({ n, text: "a" + n });
function down(n) {
  const test = tests[n % 3];
  // prettier-ignore
  const a = make(n), b = make(n), c = make(n), d = make(n), e = make(n), f = make(n), g = make(n), h = make(n);
  const first = test((last = a)) + test((last = b)) + test((last = c)) + test((last = d));
  const sum = first + test((last = e)) + test((last = f)) + test((last = g)) + test((last = h));
  if (n) return down(n - 1) + sum;
  for (const all = []; all.length < 60000;) if (all.push(make(all.length)) % 1000 === 0) Bun.gc(true);
  return 0;
}
console.log(down(3000) && last && "done");
