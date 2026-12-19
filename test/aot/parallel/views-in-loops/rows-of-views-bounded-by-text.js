// A loop up to the length of a string that carries elements of a view through Math.min or Math.max gives what it gives step by step, also where the view is too short.
import assert from "node:assert";

function distance(a, b, row) {
  for (let i = 0; i < a.length; i++) {
    let diagonal = row[0];
    let left = (row[0] = i + 1);
    for (let j = 0; j < b.length; j++) {
      const above = row[j + 1];
      left = Math.min(diagonal + (a.charCodeAt(i) === b.charCodeAt(j) ? 0 : 1), Math.min(above, left) + 1);
      row[j + 1] = left;
      diagonal = above;
    }
  }
  return row[b.length];
}

function peak(text, row) {
  let best = 0;
  for (let j = 0; j < text.length; j++) best = Math.max(Math.max(best, row[j + 2]) - 3, text.charCodeAt(j) - row[j]);
  return best;
}

const at = (row, index) => Reflect.get(row, String(index));
const least = (...numbers) => Reflect.apply(Math.min, null, numbers);
const most = (...numbers) => Reflect.apply(Math.max, null, numbers);

function distanceByHand(a, b, row) {
  a.split("").forEach((x, i) => {
    let diagonal = at(row, 0);
    let left = (row[0] = i + 1);
    b.split("").forEach((y, j) => {
      const above = at(row, j + 1);
      row[j + 1] = left = least(diagonal + (x === y ? 0 : 1), least(above, left) + 1);
      diagonal = above;
    });
  });
  return at(row, b.length);
}

const peakByHand = (text, row) => text.split("").reduce((best, x, j) => most(most(best, at(row, j + 2)) - 3, x.charCodeAt(0) - at(row, j)), 0);

const fills = [j => j, j => -j, j => (j & 1 ? 2147483647 : -2147483648), () => 2147483647];
function rowOf(length, fill) {
  const row = new Int32Array(length);
  for (let j = 0; j < length; j++) row[j] = fill(j);
  return row;
}

function ropeOf(length, letters) {
  let text = "";
  for (let j = 0; j < length; j++) text += letters[(j * j + length) % letters.length];
  return text;
}

for (const letters of ["abc", "aβc"]) {
  for (const length of [0, 1, 3, 4, 5, 8, 9, 33, 5000]) {
    for (const room of [0, 1, length >> 1, length, length + 1, length + 2]) {
      for (const fill of fills) {
        const row = rowOf(room, fill);
        const expected = rowOf(room, fill);
        assert.strictEqual(peak(ropeOf(length, letters), row), peakByHand(ropeOf(length, letters), expected));
        assert.strictEqual(distance(ropeOf(3, "cab"), ropeOf(length, letters), row), distanceByHand(ropeOf(3, "cab"), ropeOf(length, letters), expected));
        assert.strictEqual(row.join(), expected.join());
      }
    }
  }
}
