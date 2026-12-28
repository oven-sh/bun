// The build makes the counters. At run time, each gets a single holder in the heap. See static_tier/mortal.h.
const turn = () => new Promise(resolve => setImmediate(resolve));
const pair = make => [make(1), make(2)];
const [makeB, makeD] = [b => ({ b }), d => ({ d })];

// Each kind has a layout of its own. Only "b" and "d" are also made at run time, so the marker skips the others.
let counters = {
  a: pair(a => ({ a })),
  b: pair(makeB),
  c: pair(c => ({ c })),
  d: pair(makeD),
  e: pair(e => ({ e })),
  f: pair(f => ({ f })),
  g: pair(g => ({ g })),
  h: pair(h => ({ h })),
  i: pair(i => ({ i })),
  j: pair(j => ({ j })),
  k: pair(k => ({ k })),
  l: pair(l => ({ l })),
  m: pair(m => ({ m })),
  n: pair(n => ({ n })),
  o: pair(o => ({ o })),
  p: pair(p => ({ p })),
  q: pair(q => ({ q })),
  r: pair(r => ({ r })),
  s: pair(s => ({ s })),
};
// These are in the executable too, so only a guess leads to the storage that they grow into.
const [rows, values, record] = [[], [], {}];
const readers = [];

function* frame(counter) {
  yield 0;
  yield counter.i++;
}
function handOver({ a, b, c, d, e, f, g, h, i, j, k, l, m, n, o, p, q, r, s }, at) {
  const field = { a: a[at], uses: 0 };
  readers.push(() => field.a.a++ + field.uses++);
  const fields = [makeB(at), b[at]].map(b => ({ b, uses: 0 }));
  readers.push(() => fields[1].b.b++ + fields[0].uses++);
  const elements = c.slice(at, at + 1);
  readers.push(() => elements[0].c++);
  const mixed = [makeD(at), d[at]].reverse();
  readers.push(() => mixed[0].d++);
  const ownRows = Array.from({ length: 1 + at }, () => ({ size: at + 0.5, e: e[at] }));
  readers.push(() => ownRows[0].e.e++ + ownRows[0].size);
  const table = { ["key" + at]: f[at] };
  readers.push(() => table["key" + at].f++);
  const captured = g[at];
  readers.push(() => captured.g++);
  let assigned = h[at];
  readers.push(() => assigned.h++ + (assigned = 0));
  const suspended = frame(i[at]);
  suspended.next();
  readers.push(() => suspended.next().value);
  const map = new Map([[at, j[at]]]);
  readers.push(() => map.get(at).j++);
  const weak = new WeakMap([[map, k[at]]]);
  readers.push(() => weak.get(map).k++);
  const settled = Promise.resolve(l[at]);
  readers.push(async () => (await settled).l++);
  const { promise, resolve } = Promise.withResolvers();
  const waiting = (async counter => (await promise) + counter.m++)(m[at]);
  readers.push(() => (resolve(0), waiting));
  for (let count = 0; count < 5000; count++) {
    rows.push({ weight: count + 0.5, n: n[at] });
    values.push(count ? count + 0.5 : o[at]);
    record[at + "key" + count] = count ? count : p[at];
  }
  readers.push(() => rows[5000 * at].n.n++ + rows[at].weight);
  readers.push(() => values[5000 * at].o++);
  readers.push(() => record[at + "key0"].p++);
  const heir = Object.create(q[at]);
  readers.push(() => heir.q);
  const other = Promise.withResolvers();
  const all = Promise.all([r[at], other.promise]);
  readers.push(async () => (other.resolve(0), await all)[0].r++);
  const last = Promise.withResolvers();
  const reaction = (counter => last.promise.then(() => counter.s++))(s[at]);
  readers.push(() => (last.resolve(0), reaction));
}

setImmediate(async () => {
  for (let at = 0; at < process.argv.length; at++) handOver(counters, at);
  counters = null;
  await turn();
  const texts = [];
  for (let n = 0; n < 200_000; n++) texts[n % 100] = "text" + n;
  const results = [texts[0]];
  for (const read of readers) results.push(await read());
  console.log(results.join());
});
