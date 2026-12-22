// A method of a base class that only one subclass reaches reckons with that subclass's fields, and still answers for the base and for classes that come later.
class Grid {
  get size() {
    return this.rows * this.columns;
  }
  at(row, column) {
    throw new Error("no cells in " + this.constructor.name);
  }
  product(other) {
    const made = new this.constructor(this.rows, other.columns);
    for (let row = 0; row < this.rows; row++) {
      for (let column = 0; column < other.columns; column++) {
        let sum = 0;
        for (let step = 0; step < this.columns; step++) sum += this.at(row, step) * other.at(step, column);
        made.put(row, column, sum);
      }
    }
    return made;
  }
  total() {
    let sum = 0;
    for (let row = 0; row < this.rows; row++)
      for (let column = 0; column < this.columns; column++) sum += this.at(row, column);
    return sum;
  }
}
class Cells extends Grid {
  constructor(rows, columns) {
    super();
    this.rows = rows;
    this.columns = columns;
    this.data = [];
    for (let row = 0; row < rows; row++) this.data.push(new Float64Array(columns));
  }
  at(row, column) {
    return this.data[row][column];
  }
  put(row, column, value) {
    this.data[row][column] = value;
  }
}
const out = [];
const answer = run => {
  try {
    out.push(String(run()));
  } catch (error) {
    out.push(error.name + ": " + error.message);
  }
};
const one = new Cells(5, 4);
const two = new Cells(4, 6);
for (let row = 0; row < 5; row++) for (let column = 0; column < 4; column++) one.put(row, column, row * 1.5 - column);
for (let row = 0; row < 4; row++) for (let column = 0; column < 6; column++) two.put(row, column, row + column / 4);
for (let turn = 0; turn < 50; turn++) one.product(two);
answer(() => one.product(two).total());
answer(() => one.size);
answer(() => Object.assign(new Grid(), { rows: 1, columns: 2 }).total());
answer(() => Object.assign(new Grid(), { rows: 3, columns: 2 }).size);
answer(() => Grid.prototype.total.call({ rows: 2, columns: 2, at: (row, column) => row + "" + column }));
answer(() => Grid.prototype.product.call(null, two));
answer(() => new Grid().total());
const later = Function(
  "Grid",
  "return class Later extends Grid { at(row, column) { return this.seed + row * column; } put() {} }",
)(Grid);
const strange = Object.assign(new later(), { rows: 3, columns: 3, seed: "s" });
answer(() => strange.total());
answer(() => Reflect.construct(Cells, [2, 2], later).total());
answer(() => Object.setPrototypeOf(new Cells(2, 3), later.prototype).total());
const changed = new Cells(2, 2);
changed.columns = "2";
changed.data[1] = ["7", "8"];
answer(() => changed.total());
console.log(out.join("\n"));
