// Sorting with a comparator that only subtracts.
let seed = process.argv.length;
const random = () => (seed = (seed * 16807) % 2147483647);
const pick =
  (...all) =>
  () =>
    all[random() % all.length];
const KINDS = {
  integers: () => (random() % 200) - 100,
  fractions: () => random() / 7 - 1e8,
  zeros: pick(0, -0, 1, -1),
  extremes: pick(Infinity, -Infinity, Number.MAX_VALUE, -Number.MAX_VALUE, 5e-324, -5e-324, 0),
  texts: pick("3", 3, "20", 1, true, null),
  dates: () => new Date(random()),
};
const show = x => (Object.is(x, -0) ? "-0" : typeof x + +x);
const digest = list => Bun.hash.crc32(Array.from(list, show).join());

for (const [kind, make] of Object.entries(KINDS))
  for (const length of [128, 129, 257, 5000]) {
    const list = Array.from({ length }, make);
    const holey = [...list];
    delete holey[5];
    for (const given of [list, Object.freeze([...list]), holey, list.with(5, undefined), list.with(-1, "1")]) {
      const [up, down] = [given.toSorted((a, b) => a - b), given.toSorted((a, b) => b - a)];
      console.log(kind, up.push(1), digest(up), digest(down), digest(given));
      console.log(digest(given.slice().sort((a, b) => b - a)));
    }
    for (const Typed of [Int8Array, Uint32Array, Float32Array, Float64Array])
      for (const view of [Typed.from(list), Typed.from(holey)])
        console.log(digest(view.toSorted((a, b) => b - a)), digest(view), digest(view.sort((a, b) => a - b)));
  }

const numbers = Array.from({ length: 200 }, KINDS.integers);
console.log(digest([...numbers, NaN].toSorted((a, b) => a - b)));
try {
  [...numbers, 1n].toSorted((a, b) => a - b);
} catch (error) {
  console.log(error.name);
}
