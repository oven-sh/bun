// More long keys than the bridge remembers, of equal lengths and both widths, go back and forth and are dropped.
function side() {
  let [table, kept] = [{}, []];
  const steps = [
    key => (table[key] = (table[key] ?? 0) + 1),
    key => table[key],
    key => key in table,
    key => delete table[key],
    key => ((table[key] = 1), key),
    key => void (kept = [key, ...kept.slice(0, 3)]),
    key => key.slice(1) + "s",
    key => Symbol.for(key).description,
    (key, row) => row[key],
    (key, row) => (row[key] = key.length),
    (key, row) => delete row[key],
    (key, row) => Object.keys(table).filter(own => own in row).length,
    (key, row, n) => Object.keys(table).at(-n % 5),
    (key, row, n) => Object.keys(row).at(-n % 5),
    (key, row, n) => kept[n % 4],
    (key, row, n) => ((table[key] = 2), key.slice(n, -n)),
    (key, row, n) => kept[n % 4]?.slice(n),
    (key, row, n, other) => other.pick(n, ...Object.keys(table), key),
    (key, row, n, other) => other.run(n % 12, key, table, n),
  ];
  return {
    count: steps.length,
    run: (step, ...args) => steps[step](...args),
    pick: (n, ...keys) => keys[n % keys.length],
    finish: () => [...Object.entries(table).flat(), ...kept, void ([table, kept] = [{}, []])],
  };
}
// The comment leaves the text to the engine.
const sides = [side(), require("node:vm").runInThisContext(`/* bun:jsc */ (${side})()`)];
const [first, count] = process.argv.slice(2).map(Number);
for (let seed = first; seed < first + count; seed++) {
  let state = Math.imul(seed, 0x9e3779b1) | 1;
  const below = n => ((state ^= state << 13), (state ^= state >>> 17), (state ^= state << 5), (state >>> 0) % n);
  function newKey() {
    const half = "k".repeat([600, 17_000, 17_000, 30_000][below(4)]);
    const key = half + "abc\xe9\u3042"[below(5)] + half;
    return below(3) ? key : Buffer.from(key, "utf16le").toString("utf16le");
  }
  const [keys, row] = [Array.from({ length: 1 + below(8) }, newKey), {}];
  let hash = 0;
  const note = x => (hash = Bun.hash.crc32(hash + " " + x));
  for (let n = 0; n < 100; n++) {
    const [which, step, at] = [+!!below(5), below(sides[0].count), below(keys.length)];
    let result;
    for (let i = below(10) ? 1 : 40; i--;) result = sides[which].run(step, keys[at], row, n, sides[1 - which]);
    note(result);
    if (typeof result === "string" && below(2)) keys[at] = result;
    if (!below(10)) keys[at] = newKey();
    if (!below(200)) Bun.gc(true);
  }
  [...sides[0].finish(), ...sides[1].finish(), ...Object.entries(row).flat()].forEach(note);
  console.log(seed, hash);
}
