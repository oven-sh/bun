// usage: <kind> <rows>. Replaces rows that have one owner, and allocates nothing else. Prints the peak and a sum.
import { peak } from "../scarcity/peak.mjs";

const count = +process.argv[3];
// No round can use the storage of the last.
const lengthAt = n => Math.floor(500 * 0.8 ** Math.floor(n / count));

function filled() {
  const rows = [];
  for (let n = 0; n < 4 * count; n++) rows[n % count] = new Array(lengthAt(n)).fill(n + 0.5);
  let sum = 0;
  for (let n = 0; n < count; n++) sum += rows[n][n % 200];
  return sum;
}
function pushed() {
  const rows = [];
  for (let n = 0; n < 4 * count; n++) {
    const row = [];
    for (let k = lengthAt(n); k; k--) row.push(n + k / 2);
    rows[n % count] = row;
  }
  let sum = 0;
  for (let n = 0; n < count; n++) sum += rows[n][n % 200];
  return sum;
}
function typed() {
  const rows = [];
  for (let n = 0; n < 16 * count; n++) {
    const row = new Uint16Array(lengthAt(n / 4));
    for (let k = 0; k < 200; k++) row[k] = n + k;
    rows[n % (4 * count)] = row;
  }
  let sum = 0;
  for (let n = 0; n < 4 * count; n++) sum += rows[n][n % 200];
  return sum;
}
const sum = process.argv[2] === "filled" ? filled() : process.argv[2] === "pushed" ? pushed() : typed();
console.log(peak());
console.log(sum);
