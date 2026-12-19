// Arrays at each length around their first capacities: appending by index, copying at once, and zeroed storage.
const one = Math.min(process.argv.length, 1);
const show = list => `${list.length}:${Array.from(list, (x, n) => (n in list ? JSON.stringify(x) : "hole"))}`;
const rest = (first, ...others) => others;
const attempt = f => {
  try {
    return f();
  } catch (error) {
    return error.name;
  }
};

const kept = [];
for (let count = 0; count < 40 * one; count++) {
  const [small, wide, texts, objects, mixed, pairs] = [[], [], [], [], [], []];
  for (let n = 0; n < count; n++) {
    const at = count % 3 || n < count >> 1 ? n : n + 1;
    small[at] = n & 255;
    wide[at] = n * 2 ** 40;
    texts[at] = `text ${n}`;
    objects[at] = { list: [n] };
    mixed[at] = n % 3 ? n / 2 : n % 2 ? undefined : [n];
    pairs.push({ key: `key ${n}`, value: [n] });
  }
  console.log(show(small.slice(1)), show([...small]), show(rest(...small)), show(small.concat(small)));
  console.log(show(wide.slice(1)), show([...wide]), show(wide.toReversed()), show(wide.concat(small)));
  console.log(show(texts.slice(-10)), show([...texts, ...objects]), show(rest.apply(null, texts)));
  console.log(show(mixed.slice(0, -1)), show([0, ...mixed]), show(mixed.toReversed()));
  // The copies outlive what they were made from.
  kept.push(objects.slice(1), [...objects], pairs.slice(), pairs.toReversed());
  objects.length = pairs.length = 0;
  texts.push(...texts);
  texts.shift();
  texts[texts.length] = "last";
  console.log(show(texts));
}
for (const list of kept) console.log(show(list));

// A list that nothing holds starts with room in its cell.
function upTo(count) {
  const list = [];
  for (let n = 0; n < count; n++) n & 1 ? list.push(`item ${n}`) : (list[n] = `other ${n}`);
  return list;
}
for (let count = 0; count < 20 * one; count++) console.log(upTo(count).join());

for (const close of [Object.freeze, Object.seal, Object.preventExtensions]) {
  const list = [];
  list[0] = one;
  close(list);
  console.log(
    attempt(() => (list[list.length] = 2)),
    show(list),
  );
}
const sparse = [];
for (const at of [0, 3e9, 1, 2, -1, 3]) sparse[at * one] = at;
console.log(sparse.length, sparse[1], sparse[3], sparse[4], sparse[-1], sparse[3e9]);

let dirt = 0;
for (let round = 0; round < 3000 * one; round++) {
  const [bytes, next, doubles] = [
    new Uint8Array(round % 70),
    new Uint8Array(round % 70).fill(1),
    new Float64Array(round % 10),
  ];
  dirt += bytes.some(x => x) + doubles.some(x => x) + new Uint8Array(round % 70).some(x => x) + next.some(x => !x);
  bytes.fill(255);
  doubles.fill(NaN);
}
console.log(dirt);
