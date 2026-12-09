// What an earlier statement has passed on is not kept alive by a function that waits.
const gone = new Set(), registry = new FinalizationRegistry(name => gone.add(name));
const watched = name => { const it = { name }; registry.register(it, name); return it; };
const use = (a, b, c) => void 0, shown = v => ({ as: name => console.log(name, v) });
async function isGone(name) {
  for (let i = 0; i < 20 && !gone.has(name); i++) Bun.gc(true), await new Promise(go => setTimeout(go, 1));
  return gone.has(name);
}
function* asks() {
  let held = (() => watched("yield"))();
  const drop = () => (held = undefined);
  use(held);
  drop();
  shown(yield).as("yield");
}
(async () => {
  let held;
  const drop = () => (held = undefined);
  held = (() => watched("first"))();
  use(held);
  drop();
  shown(await isGone("first")).as("first");
  held = (() => watched("second"))();
  use(0, held);
  drop();
  shown(await isGone("second")).as("second");
  held = (() => watched("third"))();
  use(0, 0, held);
  drop();
  use(shown(await isGone("third")).as("third"));
  for (const [name, a, b, c, d] of [["small numbers", 1, 2, 3, 4]]) {
    const near = () => [a, b, c, d];
    held = (() => watched(name))();
    use(held, held, held);
    drop();
    shown(a + b + c + d + 5 + 6 + 7 + 8 + 9 + 10 > 0 && near && (await isGone(name))).as(name);
  }
  const it = asks();
  it.next();
  it.next(await isGone("yield"));

  const order = [], one = v => (order.push(v), v), later = async v => (await null, one(v));
  console.log([one(1), await later(2), one(3)], { a: one(4), b: await later(5) }, one(6) + (await later(7)), `${one(8)}${await later(9)}`);
  const [x = await later(10), [y = await later(11)] = [], ...z] = new Set([undefined]), { p = await later(12), [await later("q")]: q = 13, ...r } = { s: 14 };
  console.log(x, y, z, p, q, r, one(null) ?? (await later(15)), one(0) || (await later(16)), one({ f(a, b) { return this.g + a + b; }, g: 1 })?.f(one(2), await later(3)));
  console.log(new (class extends (await later(Array)) { static [await later("k")] = 1; })(await later(2)).length, Math.max(...[one(1)], await later(2), ...(await later([3]))), order.length);
  const o = { n: 1, get self() { return this; } };
  o.self.n += await later(2);
  o[await later("n")] *= await later(5);
  console.log(o.n, ((s, ...v) => s.join("|") + v)`a${one(1)}b${await later(2)}c`);
})();
