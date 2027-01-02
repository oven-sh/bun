// usage: <kind> <rows>. Drops so many rows of 4 KB, and then only makes older objects grow. Prints the peak and a sum.
import { peak } from "../scarcity/peak.mjs";

const count = +process.argv[3];
const names = Array.from({ length: 15000 }, (_, n) => "key" + n);

function addGarbage() {
  const rows = [];
  for (let n = 0; n < count; n++) rows.push(new Array(500).fill(n + 0.5));
  const sum = rows[5][1];
  return ((rows.length = 0), sum);
}
function pushed() {
  const rows = Array.from({ length: count }, () => []);
  let sum = addGarbage();
  for (const row of rows) for (let k = 0; k < 400; k++) row.push(k + 0.5);
  for (let n = 0; n < count; n++) sum += rows[n][n % 400];
  return sum;
}
function indexed() {
  const rows = Array.from({ length: count }, () => []);
  let sum = addGarbage();
  for (const row of rows) for (let k = 0; k < 400; k++) row[k] = k + 0.5;
  for (let n = 0; n < count; n++) sum += rows[n][n % 400];
  // With a key that is not known, they are dynamic.
  return sum + (rows[5][process.argv[2]] ?? Object.keys(rows[5]).length);
}
/** Each object goes from so many properties to so many. */
function named(length, from, to) {
  const all = Array.from({ length }, () => ({}));
  for (const o of all) for (let k = 0; k < from; k++) o[names[k]] = k + 0.5;
  let sum = addGarbage();
  for (const o of all) for (let k = from; k < to; k++) o[names[k]] = k + 0.5;
  for (let n = 0; n < length; n++) sum += all[n][names[n % to]];
  return sum;
}
const KINDS = {
  pushed,
  indexed,
  named: () => named(2 * count, 0, 120),
  large: () => named(count / 125, 1500, names.length),
};
const sum = KINDS[process.argv[2]]();
console.log(peak());
console.log(sum);
