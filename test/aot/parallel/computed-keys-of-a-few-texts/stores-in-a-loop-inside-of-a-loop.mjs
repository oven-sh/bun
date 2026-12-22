// Stores under a key that is one of a few known texts, in a loop inside of a loop.
// Env: KEY=y
class Vector {
  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }
}
class Watched {
  constructor() {
    this.x = 0;
    this.stored = [];
  }
  get y() {
    return this.stored.length;
  }
  set y(value) {
    this.stored.push(value);
  }
  get z() {
    return -1;
  }
}
const log = (...values) =>
  console.log(
    ...values.map(value =>
      Object.is(value, -0) ? "-0" : typeof value === "object" ? JSON.stringify(value) : String(value),
    ),
  );
const attempt = work => {
  try {
    return work();
  } catch (error) {
    return error.constructor.name;
  }
};
function plane(vector, u, v, w, columns, rows, depth, into) {
  const half = columns / 2;
  for (let row = 0; row < rows; row++) {
    const y = row * 0.5 - half;
    for (let column = 0; column < columns; column++) {
      vector[u] = column * 1.5 - half;
      vector[v] = y * -1;
      vector[w] = depth;
      into.push(vector.x, vector.y, vector.z);
      vector[u] = 0;
      vector[v] = 0;
      vector[w] = depth > 0 ? 1 : -1;
      into.push(vector.x, vector.y, vector.z);
    }
  }
}
function box(make) {
  const into = [];
  plane(make(), "z", "y", "x", 3, 2, 4, into);
  plane(make(), "x", "z", "y", 2, 3, -4, into);
  plane(make(), "x", "y", "z", 4, 1, 0.5, into);
  return into;
}
for (let turn = 0; turn < 3; turn++) log(box(() => new Vector()).join());
log(attempt(() => box(() => new Watched()).join()));
log(attempt(() => box(() => Object.freeze(new Vector(1, 2, 3))).join()));
log(attempt(() => box(() => Object.seal(new Vector(1, 2, 3))).join()));
log(attempt(() => box(() => ({ z: "z", x: "x" })).join()));
log(attempt(() => box(() => Object.create(new Vector(7, 8, 9))).join()));
log(attempt(() => box(() => Object.defineProperty(new Vector(1, 2, 3), "z", { writable: false, value: 5 })).join()));
log(attempt(() => box(() => [1, 2, 3]).join()));
log(attempt(() => box(() => null)));
function add(total, key, values) {
  for (const list of values) for (let i = 0; i < list.length; i++) total[key] += list[i];
  return total;
}
for (const key of ["x", "y", process.env.KEY])
  log(
    add(new Vector(), key, [[1, 2], [], [0.5]]),
    add(new Vector("a", "b", "c"), key, [[1], [2]]),
    add(new Vector(undefined, null, NaN), key, [[-0]]),
  );
function change(vector, key, times) {
  for (let i = 0; i < times; i++) {
    for (let j = 0; j < 3; j++) {
      vector[key] = i + j;
      if (i === 1 && j === 1) Object.freeze(vector);
    }
  }
  return vector;
}
for (const key of ["x", "z"])
  log(
    attempt(() => change(new Vector(), key, 3)),
    change(new Vector(), key, 1),
  );
