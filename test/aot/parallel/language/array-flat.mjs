function show(value) {
  if (!Array.isArray(value)) return typeof value === "string" ? JSON.stringify(value) : String(value);
  return "[" + Array.from({ length: value.length }, (_, i) => (i in value ? show(value[i]) : "hole")).join() + "]";
}

function callbacksOverAGridThatIsFlattenedAtTheEnd() {
  const rows = 8;
  let grid = Array.from({ length: rows }, (_, r) => Array.from({ length: rows }, (_, c) => (r * c) % 3));
  for (let turn = 0; turn < 4; turn++)
    grid = grid.map((row, r) => row.map((cell, c) => (cell + grid[(r + rows - 1) % rows][(c + 1) % rows]) % 5));
  return grid.flat().reduce((sum, cell) => sum * 3 + cell, 0) % 100003;
}

function rowsThatChangeBehind(depth) {
  const row = [1, 2];
  const grid = [row, [3]];
  const flat = depth ? grid.flat(1) : grid.flat();
  flat.push({});
  flat[0] = "own";
  row[1] = "late";
  return [flat.length, flat[0], flat[1], row, typeof grid[0][0], grid[1][0] + 1];
}

class Rows extends Array {}
class Plain extends Array {
  static get [Symbol.species]() {
    return Array;
  }
}

const holes = [[1, , 3], , [, 4]];
console.log(show(holes.flat()), show(holes.flat(1)), show(holes.flat(0)));

const nested = [0, [1, [2, [3, [4]]]]];
console.log(
  show(nested.flat()),
  show(nested.flat(1)),
  show(nested.flat(2)),
  show(nested.flat(Infinity)),
  show(nested.flat(-1)),
);
console.log(show(nested.flat(1).map(element => typeof element)), show(nested.flat().flat()));

const made = [Rows.from([[1], [2]]), Plain.from([[3], Rows.from([4])])];
for (const list of made) {
  const flat = list.flat();
  console.log(
    flat instanceof Rows,
    flat instanceof Plain,
    show(flat),
    show(list.flat(1)),
    list.flat(1) instanceof Rows,
  );
}
console.log(show([made[0], made[1]].flat()), [made[0]].flat()[0] === made[0][0]);

const asked = [];
const proxy = new Proxy([7, [8]], {
  get(target, key) {
    asked.push(String(key));
    return target[key];
  },
  has(target, key) {
    asked.push("has " + String(key));
    return key in target;
  },
});
console.log(show([[6], proxy].flat()), asked.join());
asked.length = 0;
console.log(show([proxy].flat(1)), asked.join());

const getter = [1];
Object.defineProperty(getter, 1, { get: () => "got", enumerable: true });
console.log(show([getter].flat()), show([[[getter]]].flat(1).length));

const mixed = ["text", 5, null, undefined, { length: 1, 0: "x" }, () => 1, [true], new Set([1])];
console.log(
  mixed
    .flat()
    .map(element => typeof element)
    .join(),
  mixed.flat(1).length,
);

const objects = [[{ v: 1 }], [{ v: 2 }]];
objects.flat()[0].v = "changed";
console.log(objects[0][0].v, objects[1][0].v + 1);

console.log(
  [1, 2]
    .flatMap(n => [n, [n]])
    .map(element => typeof element)
    .join(),
  show([1, 2].flatMap(n => (n === 1 ? [] : n))),
);
console.log(
  callbacksOverAGridThatIsFlattenedAtTheEnd(),
  show(rowsThatChangeBehind(false)),
  show(rowsThatChangeBehind(true)),
);
