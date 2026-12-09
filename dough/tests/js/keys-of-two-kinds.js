// A key that is a text at times and a number at others stays what it is, whatever it has been taken for.
const list = Array.from({ length: 40 }, (_, i) => i);
const above = { a: 1 };
const ways = {
  put(q, s) { for (let i = 0; i < 40; i++) q[s] = i; return s; },
  putOf(q, s) { for (q[s] of list); return s; },
  get(q, s) { let t = 0; for (let i = 0; i < 40; i++) t += q[s] | 0; return s; },
  both(q, s) { for (let i = 0; i < 40; i++) q[s] = (q[s] | 0) + 1; return s; },
  has(q, s) { let t = 0; for (let i = 0; i < 40; i++) if (s in q) t++; return s; },
  kept(q, s) { let last; for (let i = 0; i < 40; i++) (q[s] = i), (last = s); return last; },
};
for (const [name, f] of Object.entries(ways)) {
  for (const first of [0, 1, 2, 3]) {
    const g = new Function("list", "return function " + f.toString())(list), odd = { toString: () => "a" };
    let wrong = 0;
    for (let n = 0; n < 6000; n++) {
      const s = n === 5000 ? odd : n === 5500 ? 1.5 : (n + first) & 1 ? "a" : n & 6;
      if (g(first < 2 ? { a: 1, b: 2 } : Object.create(above), s) !== s) wrong++;
    }
    console.log(name, first, wrong);
  }
}
