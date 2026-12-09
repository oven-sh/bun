// Classes that are made again and again are collected, whatever hot code has met them.
function family(n) {
  class Base { constructor() { this.a = n; } get b() { return this.a + 1; } m() { return n; } }
  class Sub extends Base { constructor() { super(); this.c = List.of(n, 2); } m() { return super.m() + 1; } }
  class List extends Array {}
  return Sub;
}
const uses = [
  o => o.a, o => o.b, o => o.m(), o => o.c[0], o => o.c.length, o => ((o.a = 3), 1), o => o.a + o.b, o => o.m() + o.a,
  o => ({ ...o }).a, o => (o.none === undefined ? 1 : 0), o => ("b" in o ? 1 : 0), o => o.c[1] + o.a,
];
const Lasting = family(-1), kept = new Lasting(), refs = [];
function round(n) {
  const Sub = family(n), o = new Sub(), use = uses[(n >> 1) % uses.length];
  refs.push(new WeakRef(Sub));
  let sum = 0;
  for (let i = 0; i < 20000; i++) sum += use(o) + (n > 48 ? use(kept) : 0);
  return sum;
}
async function main() {
  let sum = 0;
  for (let n = 0; n < 72; n++) {
    sum += round(n);
    await new Promise(go => setTimeout(go, 0));
    if (n % 24 === 23) Bun.gc(true);
  }
  await new Promise(go => setTimeout(go, 0));
  Bun.gc(true);
  const left = refs.filter(it => it.deref() !== undefined).length;
  console.log(sum, left <= 3 || left, uses.map(use => use(kept)).join(), new Lasting().m());
}
main();
