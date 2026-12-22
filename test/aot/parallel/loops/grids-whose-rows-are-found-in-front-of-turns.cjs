// Loops over the columns of a grid whose rows are found in front of the loop, by constants and under the counter of an inner loop of a constant number of turns. The turns fill lists of their own. The rows are of every kind, one row at two places, the grid itself, and change while a loop runs.
"use strict";
const show = v =>
  v === undefined
    ? "_"
    : Object.is(v, -0)
      ? "-0"
      : typeof v === "bigint"
        ? v + "n"
        : Array.isArray(v)
          ? "[" + v.length + "]"
          : typeof v === "object" && v
            ? "o"
            : String(v);
const gridOf = (h, w, f) => Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => f(y, x)));
function columns(grid, n) {
  let out = "";
  for (let x = 0; x < n; x++) {
    const t = [];
    for (let y = 0; y < 3; y++) t.push(grid[y][x]);
    out += t.map(show).join("") + "|";
  }
  return out;
}
function sums(grid, n) {
  let sum = 0;
  for (let x = 0; x < n; x++) {
    const t = [0, 0, 0];
    for (let y = 0; y < 3; y++) t[y] = grid[y][x];
    sum += t[0] * 2 + t[1] - t[2];
  }
  return show(sum);
}
function shifted(grid, n) {
  for (let x = 0; x < n; x++) {
    const t = new Array(3);
    for (let y = 0; y < 3; y++) t[y] = grid[y][x];
    for (let y = 0; y < 3; y++) grid[(y + 1) % 3][x] = t[y];
  }
  return grid;
}
function constants(grid, n) {
  let out = 0;
  for (let x = 0; x < n; x++) {
    const a = grid[0][x],
      b = grid[2][x];
    grid[1][x] = a;
    out += a === b ? 1 : 0;
  }
  return out;
}
const said = grid =>
  Array.from(grid, row => (row && row.length >= 0 ? Array.from(row, show).join(",") : show(row))).join(";");
const makers = {
  whole: () => gridOf(3, 5, (y, x) => y * 5 + x),
  doubles: () => gridOf(3, 5, (y, x) => x / 2 - y),
  texts: () => gridOf(3, 5, (y, x) => "" + y + x),
  mixed: () => gridOf(3, 5, (y, x) => [x, "t", null, undefined, 0.5][x]),
  objects: () => gridOf(3, 5, () => ({})),
  holes: () => {
    const g = gridOf(3, 5, (y, x) => x);
    delete g[1][1];
    delete g[2][4];
    return g;
  },
  short: () => [[1, 2], [3], [4, 5, 6]],
  views: () => [new Uint8Array([1, 2, 3, 4, 5]), new Float32Array(5).fill(0.5), new Int16Array(5).fill(-3)],
  twice: () => {
    const g = gridOf(3, 5, (y, x) => x + y);
    g[2] = g[0];
    return g;
  },
  itself: () => {
    const g = gridOf(3, 5, (y, x) => x);
    g[1] = g;
    return g;
  },
  likes: () => [{ 0: 1, 1: 2, length: 2 }, "text", [1n, 2n, 3n, 4n, 5n]],
  frozen: () => {
    const g = gridOf(3, 5, (y, x) => x);
    Object.freeze(g[0]);
    return g;
  },
  few: () => gridOf(2, 5, (y, x) => x),
};
for (const [name, make] of Object.entries(makers)) {
  const out = [];
  for (const way of [
    g => columns(g, 5),
    g => sums(g, 5),
    g => said(shifted(g, 5)),
    g => constants(g, 5),
    g => columns(g, 7),
    g => sums(g, 0),
  ]) {
    try {
      out.push(name === "itself" ? String(way(make())).length : way(make()));
    } catch (error) {
      out.push(error.constructor.name);
    }
  }
  console.log(name, out.join(" "));
}
for (let k = 0; k < 60; k++) {
  columns(makers.whole(), 5);
  sums(makers.doubles(), 5);
  shifted(makers.whole(), 5);
  constants(makers.whole(), 5);
}
// The grid and its rows change while a loop runs.
const changing = gridOf(3, 6, (y, x) => y + x);
let asked = 0;
Object.defineProperty(changing[1], 2, {
  configurable: true,
  get() {
    asked++;
    changing[2] = [90, 91, 92, 93, 94, 95];
    changing[0].length = 4;
    return 50;
  },
  set(v) {
    asked += 10;
  },
});
console.log(columns(changing, 6), asked, sums(changing, 4), asked);
console.log(said(shifted(changing, 3)), asked);
const proxied = new Proxy(
  gridOf(3, 4, (y, x) => x * y),
  {
    get(target, key) {
      if (key === "2") asked++;
      return target[key];
    },
  },
);
console.log(columns(proxied, 4), sums(proxied, 4), constants(proxied, 2), asked);
class Rows extends Array {
  get 1() {
    return [7, 8, 9];
  }
}
const heir = new Rows();
heir.push([1, 2, 3]);
Object.defineProperty(heir, 2, { value: [4, 5, 6] });
console.log(columns(heir, 3), sums(heir, 2));
