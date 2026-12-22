"use strict";
// The second position runs past the end of every row, then both do.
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
const rows = numbers.map(r => Float64Array.from(r));
for (let at = 0; at < 7; at++) {
  turn(rows, at, 0.6, 0.8);
  show(rows);
}
console.log(said.join("\n"));
