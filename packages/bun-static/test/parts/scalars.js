// Literals that stay in variables, and loops for the methods of arrays. An argument adds what no profile has seen.

let log = [];
const check = o => (o.n % 2 ? { ok: true, value: o.n } : (o.other ?? { ok: false, code: o.text, code: o.n }));
const again = o => (o.n > 1e9 ? o.other : check(o));
const pair = o => (o.n < 0 ? o.other : o.n > 1e9 ? [o.n] : o.text ? [o.n, o.text] : [, o.n]);
const scaled = (n, { by = 2, plus = 0 } = {}) => n * by + plus;
function guarded(o) {
  try {
    return { value: o.n + 1 };
  } finally {
    if (!o.text) throw new RangeError();
  }
}
const cases = [
  o => {
    const r = again(o);
    return r?.ok ? r.value : [r.code, r.missing];
  },
  o =>
    [1 / (o.n % 2), 1 / (-o.n % 2), 7 % (o.n - 2), (o.n * 2) % 2.5, (o.n * 2) % 7, 1 / (((o.n - 2) * -1) % 3)]
      .join()
      .split(","),
  o => typeof check(o).toString + check(o)[0],
  o => {
    const [a, b] = pair(o);
    return [b, a];
  },
  o => pair(o).length + pair(o)[1] + pair(o).at,
  o => {
    const [a] = o.text ? [o.n] : { 0: o.n, length: 1 };
    return a;
  },
  o => scaled(o.n, { plus: o.n }) + scaled(o.n) + scaled(o.n, o.other),
  o => {
    let [last, before] = [{ value: o.n }];
    for (let n = 0; n < 3; n++) ((before = last), (last = (n === 1 && o.other) || { value: last.value + n }));
    return [before.value, last.value];
  },
  o => {
    let r = { value: o.text };
    try {
      r = guarded(o);
    } catch {}
    return r.value;
  },
  o => o.list.filter(x => (o.meddle?.(o.list), x !== o.n)).length,
  o => o.list.filter(x => (o.meddle?.(o.list), x)).map((x, n, all) => (o.meddle?.(all), x + n)),
  o => o.list.reduce((sum, x, n, all) => (o.meddle?.(all), sum + x + n), 0),
  o => o.list.reduce((last, x) => ({ last, x }), {}),
  o =>
    o.list.map(function (x) {
      return [typeof this, x, o.n, arguments.length];
    }),
  o => {
    const [map, seen] = [new Map(o.list.entries()), []];
    for (const [n, x] of o.list.entries()) (seen.push(n, x), n || o.meddle?.(o.list));
    for (const [n, x] of map) (seen.push(n, x), o.meddle && n < 40 && map.set(n + 7, x).delete(n + 1));
    const values = map.values();
    for (const x of values) seen.push(x);
    map.set("late", 1);
    for (const x of values) seen.push(x);
    return seen;
  },
];
const usual = n => ({ n, text: "a", list: [1, 0, 2, 3, 4, 5], other: undefined, meddle: undefined });
for (let n = 0; n < 3000; n++) for (const f of cases) f(usual(n));

const spy = target => new Proxy(target, { get: (o, key) => (log.push(String(key)), o[key]) });
let kept;
const keeps = f => ((kept = f), spy([]));
const unusual = [
  ...[-2, 2, 3, 2e9, "4", 5n].flatMap(n =>
    [null, 0, "xy", { ok: 1, value: 7 }, spy({}), spy([8, 9]), new Set([1])].map(other => () => ({ n, other })),
  ),
  () => ({ text: "" }),
  ...[[], [, 1, , 2], Array(99).fill("x"), new Uint8Array(3), spy([1, 2])].map(list => () => ({ list })),
  () => ({ list: { reduce: keeps, filter: keeps, map: keeps } }),
  ...[a => a.pop(), a => a.push(9), a => (a.length = 0), a => delete a[2], a => a.x.y].map(meddle => () => ({
    meddle,
  })),
];
for (const f of process.argv[2] ? cases : [])
  for (const make of unusual) {
    [log, kept] = [[]];
    try {
      log.push(f({ ...usual(2), ...make() }));
      log.push(kept?.(1, 2, 3), kept?.length);
    } catch (error) {
      log.push(error.name);
    }
    console.log(
      JSON.stringify(log.slice(), (_, x) =>
        typeof x === "bigint" ? `${x}n` : typeof x === "string" ? x.slice(0, 12) : x,
      ),
    );
  }
