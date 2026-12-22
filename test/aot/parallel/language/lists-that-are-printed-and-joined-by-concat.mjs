const asked = [];
Object.defineProperty(Array.prototype, "stack", {
  configurable: true,
  get() {
    asked.push(this.length);
    if (Array.isArray(this[0])) this[0] = ["changed"];
    return "laid on lists";
  },
});
Function.prototype.cause = function () {};

function sum(rows) {
  let total = 0;
  for (const row of rows) for (const cell of row) total += cell;
  return total;
}

function twice(text) {
  return text + text;
}

let grid = Array.from({ length: 3 }, (_, r) => Array.from({ length: 3 }, (_, c) => r * c));
for (let turn = 0; turn < 3; turn++) grid = grid.map((row, r) => row.map((cell, c) => cell + grid[c][r] + 1));
console.log(grid);
console.log(sum(grid), twice("a"), twice(2), asked.length);
console.log({ grid, twice: twice.name }, new Map([["grid", grid]]));
console.log(sum(grid), JSON.stringify(grid), structuredClone(grid).length);
delete Array.prototype.stack;

const types = list =>
  list.length +
  ":" +
  list.map(element => (Array.isArray(element) ? "list" + element.length : typeof element + String(element))).join();
const spreads = { length: 2, 0: "x", 1: "y", [Symbol.isConcatSpreadable]: true };
const stays = Object.assign([1, 2], { [Symbol.isConcatSpreadable]: false });
const proxied = new Proxy([5, 6], {});
const rows = [[1, 2], [3], [], [, 4]];
console.log(types([].concat(...rows)), types([].concat(rows)), types([].concat.apply([], rows)));
console.log(types(rows.reduce((all, row) => all.concat(row), [])), types(rows[0].concat(5, [6, [7]])));
rows.push([spreads], [stays]);
console.log(types([].concat(...rows)));
for (const value of [spreads, stays, proxied, "text", 5, null, undefined])
  console.log(types([].concat(...[value, [0]])));
const joined = [].concat(...[[1], [2]]);
joined[0] = "own";
rows[0][0] = 1.5;
console.log(joined.join(), rows[0][0] + 1, sum([[1, 2], [3]]));
