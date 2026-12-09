// Literals and fields that define what is there already
const spread = (a, n) => ({ ...a, n }), twice = (a, n) => ({ n: 0, ...a, n, m: n }), over = n => ({ get n() { return -1; }, ...{}, n });
const symbol = Symbol("s"), keyed = (a, n) => ({ ...a, [symbol]: n }), under = (a, n) => ({ ...a, n, get n() { return 7; } });
class Given { constructor(o) { return o; } }
class Fields extends Given { n = 5; }
const sources = [{ n: 1 }, { n: 1.5, x: 2 }, { x: 1, n: "s" }, { x: 1 }, {}, { get n() { return 3; } }, Object.freeze({ n: 4 }), [1], "ab", null, { [symbol]: 1, n: 2 }];
const given = [() => ({ n: 1 }), () => Object.defineProperty({}, "n", { value: 1, writable: true, configurable: true }), () => Object.freeze({ n: 1 }),
  () => ({ set n(x) { throw new Error("set"); } }), () => Object.seal({ n: 1 }), () => new Proxy({ n: 1 }, {}), () => Object.assign(() => {}, { n: 1 })];
const show = o => Reflect.ownKeys(o).map(k => { const d = Object.getOwnPropertyDescriptor(o, k); return String(k) + ":" + ("value" in d ? String(d.value).slice(0, 9) : "get") + +d.writable + +d.enumerable + +d.configurable; }).join();
let sum = 0;
for (let known = 1; known <= sources.length; known++) {
  let last = "";
  for (let i = 0; i < 1500; i++) {
    const a = sources[i % known], made = [spread(a, i), twice(a, i / 2), over(i), keyed(a, i), under(a, i)];
    sum += made[0].n + made[1].n + made[1].m + made[2].n + made[3][symbol] + made[4].n;
    const o = given[i % Math.min(known, given.length)]();
    let said;
    try { said = new Fields(o).n; } catch (e) { said = e.constructor.name; }
    if (i >= 1500 - known) last += made.map(show).join(" ") + " " + said + " " + show(o) + "\n";
  }
  console.log(known, sum, last.length, last.slice(-230));
}
let state = { n: 0, list: [], user: { name: "", age: 1 } };
for (let i = 0; i < 12000; i++) state = i & 1 ? { ...state, n: state.n + (i > 9000 ? 0.5 : 1) } : { ...state, user: { ...state.user, name: i > 10500 ? i : "u" + (i & 3) } };
console.log(JSON.stringify(state), show(sources[0]));
