"use strict";
// Every row is a Uint8ClampedArray.
function turn(rows, at, sine, cosine) {
  let held;
  for (let k = 0; k < rows.length; k++) {
    held = rows[k][at + 1];
    rows[k][at + 1] = rows[k][at] * sine + held / 2;
    rows[k][at] = (held - rows[k][at]) * cosine;
  }
}
const numbers = JSON.parse(
  "[" +
    Array.from(
      { length: 6 },
      (_, r) => "[" + Array.from({ length: 5 }, (_, c) => ((r * 5 + c) % 7) + 0.25).join() + "]",
    ).join() +
    "]",
);
const said = [];
function show(rows) {
  said.push(rows.map(row => Array.from({ length: 6 }, (_, c) => String(row[c])).join(",")).join(";"));
}
const rows = numbers.map(r => Uint8ClampedArray.from(r, v => v * 37));
for (let at = 0; at < 6; at++) {
  turn(rows, at, 0.6, -0.8);
  show(rows);
}
turn(rows, 1, 1e9, NaN);
show(rows);
console.log(said.join("\n"));
