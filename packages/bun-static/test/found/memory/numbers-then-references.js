// open, dynamic --check, parts, parts --check, sealed
import { check, zero } from "./common.js";

// The marker skips a page in which it has found only numbers, until something is stored or made there.
const ways = [
  (a, x) => ((a[a.length >> 1] = x), a),
  (a, x) => (a.pop(), a.push(x), a),
  (a, x) => (a.shift(), a.unshift(x), a),
  (a, x) => a.fill(x, -3),
  (a, x) => (a.splice(40, 1, x), a),
  (a, x) => Object.assign(a, { 30: x }),
  (a, x) => a.with(20, x),
  (a, x) => ((a[20] = x), a.slice()),
  (a, x) => [...a.slice(1), x],
  (a, x) => a.map((y, n) => (n === 50 ? x : y)),
  (a, x) => ((a[0] = x), Bun.gc(true), a.reverse()),
  (a, x) => ((a[0] = x), Bun.gc(true), a.copyWithin(-1, 0).fill(0, 0, 1)),
];
function attempt(way, length) {
  let rows = Array.from({ length: 256 }, () => Array(length).fill(zero));
  for (let n = 0; n < 4; n++) (Bun.gc(true), n === 2 && (rows = rows.filter((_, n) => n % 2)));
  for (let n = 0; n < rows.length; n += 17) rows[n] = way(rows[n], { n });
  Bun.gc(true);
  const others = Array.from({ length: 2000 }, () => ({ n: -1 }));
  for (let n = 0; n < rows.length; n += 17) check(`${ways.indexOf(way)}, ${length}`, rows[n].find(x => x).n === n);
  return others.length;
}
for (const way of ways) for (const length of [128, 512, 3072]) attempt(way, length);
console.log("done");
