// The comparator is called as in Bun, so even an inconsistent one gives the same order.
let seed = process.argv.length;
const random = limit => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % limit;
const shapes = [
  () => random(1000),
  i => i,
  i => -i,
  i => (random(30) ? i : random(1000)),
  i => (i % 97) * 40 + (i >> 7),
  i => ((i >> 4) % 13) * 100 + (i & 15),
  () => (random(9) ? random(50) : NaN),
];
for (const length of [2, 7, 8, 9, 14, 64, 65, 130, 777, 5000]) {
  let hash = 0;
  const note = x => (hash = (Math.imul(hash, 31) + (x | 0)) | 0);
  for (const shape of shapes) {
    const rows = Array.from({ length }, (_, id) => ({ id, key: shape(id) }));
    const view = Float64Array.from(rows, row => row.key);
    for (const row of rows.toSorted((a, b) => (note(a.id), note(b.id), a.key - b.key))) note(row.id);
    for (const name of rows.map(row => "n" + row.id).sort(() => random(8) - 2)) note(+name.slice(1));
    for (const x of view.sort((a, b) => (note(a), note(b), b - a))) note(x);
  }
  console.log(length, hash);
}

// One that only subtracts is not called. Each of these lists is laid out in another way.
function show(list) {
  let hash = 0;
  for (let i = 0; i < list.length; i++)
    for (const c of i in list ? (Object.is(list[i], -0) ? "-0" : typeof list[i] + list[i]) : "hole")
      hash = (Math.imul(hash, 31) + c.charCodeAt(0)) | 0;
  console.log(list.length, hash);
}
const EDGES = [0, -0, Infinity, -Infinity, 5e-324, -5e-324, 1.5, -1.5, Number.MAX_VALUE];
for (const length of [129, 3000]) {
  show(Array.from({ length }, () => random(256) & 255).sort((a, b) => b - a));
  show(Array.from({ length }, () => random(1 << 16) << 16).sort((a, b) => a - b));
  show(Array.from({ length }, () => (random(1 << 16) << 16) * 1000 + 1).sort((a, b) => b - a));
  show(Array.from({ length }, () => (random(9) ? (random(99) & 255) - 50 : null)).sort((a, b) => a - b));
  show(Array.from({ length }, () => (random(9) ? random(1 << 16) << 16 : null)).sort((a, b) => a - b));
  show(Array.from({ length }, () => (random(9) ? random(99) / 7 : undefined)).sort((a, b) => b - a));
  show(Array.from({ length }, () => (random(9) ? random(99) / 7 : NaN)).sort((a, b) => a - b));
  show(Array.from({ length }, () => (random(9) ? random(99) : "" + random(99))).sort((a, b) => a - b));
  show(Array.from({ length }, () => (length ? EDGES[random(9)] : "")).sort((a, b) => b - a));
  show(Array.from({ length }, () => EDGES[random(9)]).sort((a, b) => a - b));
  show(Array.from({ length }, () => random(2) > 0).sort((a, b) => a - b));
  show(Float32Array.from({ length }, () => EDGES[random(9)]).sort((a, b) => b - a));
  show(Uint32Array.from({ length }, () => random(1 << 16) << 16).sort((a, b) => a - b));
  show(Int8Array.from({ length }, () => random(256)).sort((a, b) => b - a));
  const holey = new Array(2 * length);
  for (let i = 0; i < length; i++) holey[2 * i] = random(99) - 50;
  show(holey.sort((a, b) => a - b));
}
