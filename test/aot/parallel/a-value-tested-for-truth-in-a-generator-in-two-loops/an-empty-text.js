// A generator that is asked `if (y) return y.k` inside two loops, where y is an object once and an empty text once. What the way out no longer reads is still read on the other way.
const sh = x => String(x);
let out = [],
  fuel = 30;
const xs = [1, 2, 3],
  o = { n: 0 };
const t = async (n, f) => {
  out = [];
  o.n = 0;
  try {
    await f();
  } catch (e) {
    out.push("x" + e?.name);
  }
  console.log(n, out.slice(0, 60).join());
};
const m0 = {
  async *g(y, lim) {
    let a = 0,
      b = 1,
      v = y;
    const i = 0;
    for (const i of xs) {
      for await (const i of xs) {
        if (i === 1) yield 1;
        if (y) {
          return y.k;
        }
      }
      try {
        out.push(sh(xs[i & 3]));
      } catch {
        v = 1;
      } finally {
        out.push("f");
      }
    }
    return a;
  },
};
const f0 = (y, l) => m0.g(y, l);
const m1 = {
  async *g(y, lim) {
    let a = 0,
      b = 1,
      v = y;
    const i = 0;
    a = (y | 0) + i;
    out.push(sh((y | 0) + i));
    v = yield 1;
    out.push(sh(a), sh(v));
    return a;
  },
};
const f1 = (y, l) => m1.g(y, l);
await t("0", async () => {
  const it = f0({ k: 1 });
  out.push(sh((await it.next()).value), sh((await it.next()).value));
});
await t("0", async () => {
  const it = f0("", 2);
  let n = 0;
  for await (const q of it) {
    n++;
    if (n > 12) break;
  }
  out.push(n);
});
await t("1", async () => {
  const z = f1(NaN, 2);
  out.push(sh((await z.next()).value));
  out.push(sh((await z.next()).value));
});
console.log("END");
export {};
