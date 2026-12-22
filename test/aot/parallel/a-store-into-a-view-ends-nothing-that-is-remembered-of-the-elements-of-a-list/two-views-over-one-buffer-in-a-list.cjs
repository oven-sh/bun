"use strict";
// A store through one row is seen through another row over the same bytes.
const data = JSON.parse(
  "[" +
    Array.from(
      { length: 6 },
      (_, i) => "[" + Array.from({ length: 6 }, (_, j) => (i * 6 + j) / 4).join() + "]",
    ).join() +
    "]",
);
function turn(grid, side, at, sine, cosine) {
  for (let k = 0; k < side; k++) {
    const held = grid[k][at + 1];
    grid[k][at + 1] = grid[k][at] * sine + held / 2;
    grid[k][at] = (held - grid[k][at]) * cosine;
  }
}
const make = round => {
  const buffer = new ArrayBuffer(48 * 3),
    grid = [];
  for (let i = 0; i < 6; i++) {
    const row = new Float64Array(buffer, 48 * (round > 1 ? i % 3 : i >> 1), 6);
    row.set(data[i]);
    grid.push(row);
  }
  return grid;
};
const said = [];
for (let round = 0; round < 5; round++) {
  const grid = make(round);
  try {
    for (let at = 0; at < 4; at++) turn(grid, grid.length, at, 0.5 + round, 0.25);
    said.push(
      grid
        .map(row =>
          row === grid
            ? "itself"
            : row === null
              ? "null"
              : Array.from(row)
                  .map(x => (typeof x === "number" ? +x.toFixed(3) : String(x)))
                  .join("+"),
        )
        .join(" "),
    );
  } catch (error) {
    said.push(error.name);
  }
}
console.log(said.join("\n"));
