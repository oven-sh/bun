// A computed number is the same value behind its box: an int32 as a key, a negative zero, a NaN and a fraction with few bits.
// STATISTIC: SpeculativeBodies >= 1
// The compiler cannot tell which function this is, so what it is handed escapes.
const unseen = name => Reflect[process.argv[9] ?? name];
function scale(cell, factor) {
  cell.value = (cell.value * factor) / factor;
}
const impureNaN = new Float64Array(new Int32Array([-1, -1]).buffer)[0];
const numbers = [0, -0, 0.1, NaN, impureNaN, Infinity, -Infinity, 5e-324];
for (const power of [0, 21, 22, 30, 31, 32, 52, 53]) {
  for (const step of [-1, -0.5, 0, 0.5, 1]) numbers.push(2 ** power + step, -(2 ** power) + step);
}
const places = new Map(numbers.map((number, place) => [number, place]));
for (const number of numbers) {
  const cell = { value: number };
  scale(cell, 0.5 + 1.5 * Math.sign(process.argv.length));
  unseen("apply")(scale, null, [cell, 4]);
  console.log(cell.value, Object.is(cell.value, number), places.get(cell.value), numbers.indexOf(cell.value), "abc"[cell.value]);
}
