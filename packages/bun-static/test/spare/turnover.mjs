// Patterns come and go at all ages, in a heap that is much of the memory.
const ballast = Array.from({ length: 200 }, (_, n) => `${n}`.padEnd(6e4, "ab").toUpperCase());
const kept = Array.from({ length: 300 }, () => /none/);
let [seed, sum] = [process.argv.length, 0];
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
for (let n = 0; n < 6e4; n++) {
  const id = below(600);
  const pattern = new RegExp(`^/items/${id}$`);
  if (!pattern.test(`/items/${id}`)) throw new Error(`${pattern} is not number ${id}`);
  if (!below(8)) kept[below(kept.length)] = pattern;
  if (!below(40)) ballast[below(ballast.length)] = `${n}`.padEnd(6e4, "ab").toUpperCase();
  sum += kept[below(kept.length)].source.length + ballast[below(ballast.length)].charCodeAt(0);
}
console.log(sum);
