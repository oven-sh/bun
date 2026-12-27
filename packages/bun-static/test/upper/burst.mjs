// Most of a heap dies, and some of each page stays.
const [all, notes, ranks] = [new Set(), new WeakMap(), new Map()];
function make(n) {
  let count = n;
  const o = { n, text: "text " + n, wide: "ā" + n, short: [n, { n }], long: [], queue: [], next: () => count++ };
  for (let k = 0; k < n % 23; k++) (o.long.push("item " + k), o.queue.push([k]), (o.text += k));
  for (let k = 0; k < n % 7; k++) o["key" + k] = [k];
  if (n % 11) o.queue = o.text.repeat(3).slice(2);
  else (o.queue.shift(), (o.bytes = new Uint8Array(3).fill(n)));
  return (notes.set(o, { n }), o);
}
const show = o => JSON.stringify([o, notes.get(o), o.next()]);
const turn = () => new Promise(setImmediate);
for (let n = 0; n < process.argv[2]; n++) if ((all.add(make(n)), n % 500 === 0)) await turn();
const peak = process.memoryUsage.rss();
for (const o of all) o.n % 29 ? all.delete(o) : ranks.set(o.short, o.n);
for (let n = 0; n < 3; n++) (await turn(), Bun.gc(true), await turn());
console.log(
  [...all].every(o => all.has(o) && ranks.get(o.short) === o.n && show(o) === show(make(o.n))),
  process.memoryUsage.rss() < peak / 2,
);
