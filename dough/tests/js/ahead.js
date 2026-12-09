// What a loop asks only in some rounds. The profile is only of the first part.
const out = [];
const late = n => n > 150;
let seed = 3;
const next = n => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % n;
const row = k => Array.from({ length: 16 }, (_, i) => (i * k) & 255);

function tables(g, from, to, n) {
  for (let i = 0; i < n; i++) to[i] = i < 3 ? from[i] : g[0][from[i] & 15] ^ g[1][i & 15];
  return to;
}
function appends(g, from, to, n) {
  for (let i = 0; i < n; i++) to[to.length] = i < 3 ? from[i] : g[0][from[i] & 15] + g[2][i & 15];
  return to;
}
class Box {
  constructor(inner) {
    this.inner = inner;
    this.count = 0;
  }
  sum(from, n, least) {
    let s = 0;
    for (let i = 0; i < n; i++) if (from[i] > least) s += this.inner.values[i & 15] + this.inner.bias;
    return s;
  }
  swaps(from, n, other, at, value) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      if (from[i] & 1) s += this.inner.values[i & 15] + this.inner.bias;
      if (i === at) other.inner = value;
    }
    return s;
  }
  counts(from, n, other) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      if (i > 1) s += this.inner.values[this.count & 15];
      other.count = i;
    }
    return s;
  }
}
function flagged(from, n, uses, table) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    if (uses) s += i > 2 ? table.values[from[i] & 15] + table.bias : 1;
    s += i > 1 ? from[0] + from[1] : 0;
  }
  return s;
}
function calls(from, n, box, f) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    if (i > 2) s += box.inner.values[from[i] & 15] + box.inner.bias;
    if (i === 5) f(box);
  }
  return s;
}
const scoped = (() => {
  let table = row(5), shift = 1;
  return {
    set: (t, k) => void ((table = t), (shift = k)),
    sum(from, n, at) {
      let s = 0;
      for (let i = 0; i < n; i++) {
        if (i > 2) s += table[from[i] & 15] << shift;
        if (i === at) shift = i & 3;
      }
      return s;
    },
  };
})();
function rows(m, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    if (i & 2) s += m[1][i & 7] * m[0][1];
    m[2][i & 7] = s;
  }
  return s;
}
class Grid extends Array {
  constructor(rows, columns) {
    if (arguments.length === 1) super(...rows);
    else super(rows);
    for (let i = 0; arguments.length > 1 && i < rows; i++) this[i] = new Array(columns);
    this.given = arguments.length;
  }
  get(i, j) {
    return this[i][j];
  }
  times(other, m, n, p, into) {
    const column = new Array(n);
    for (let j = 0; j < p; j++) {
      for (let k = 0; k < n; k++) column[k] = other.get(k, j);
      for (let i = 0; i < m; i++) {
        let s = 0;
        for (let k = 0; k < n; k++) s += this.get(i, k) * column[k];
        into[i][j] = s;
      }
    }
    return into.given + " " + into.join(";");
  }
}
class Turned {
  constructor(grid) {
    this.grid = grid;
  }
  get(i, j) {
    return this.grid.get(j, i);
  }
}
Turned.prototype.times = Grid.prototype.times;
function nested(box, from, m, n, other, at) {
  let s = 0;
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) s += box.inner.values[(i + j) & 15] + from[0];
    if (i === at) other.inner = box.spare;
    s += box.inner.bias;
  }
  return s;
}
class Cell {
  constructor(held) {
    this.held = held;
    this.step = 0;
  }
}
function steps(cell, other, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    if (i > 1) s += cell.held.values[cell.step & 15] + cell.held.bias;
    other.step = i;
  }
  return s;
}
function descend(cell, depth, value) {
  if (depth > 0) return descend(cell, depth - 1, value) + descend(cell, depth - 2, value);
  cell.held = value;
  return 1;
}
function descends(cell, other, n, value) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    if (i > 1) s += cell.held.values[i & 15] + cell.held.bias;
    if (i === 5) s += descend(other, 3, value);
  }
  return s;
}
function counted(a, b) {
  let s = arguments.length * 100;
  for (let i = 0; i < arguments.length; i++) s += arguments[i];
  return s + " " + a + " " + b;
}
const inner = k => ({ values: row(k), bias: k });
const hooks = [b => void b.count++, b => void (b.count = 0), b => void b.count--, b => void (b.count += 2), b => void (b.count *= 2), b => void (b.inner = inner(9)), b => void (b.inner.bias = 0.5), b => void (b.inner.values.length = 4)];
const attempt = f => {
  try {
    return String(f());
  } catch (e) {
    return e.name;
  }
};
for (let round = 0; round < (process.env.DOUGH_PROFILE ? 150 : 900); round++) {
  const rarely = (usual, ...others) => (late(round) && next(3) === 0 ? others[next(others.length)] : usual);
  const n = rarely(24, 0, 1, 3, 4, 30), from = Array.from({ length: 28 }, () => next(200));
  const g = () => rarely([row(3), row(7), row(11)], [row(3)], [row(3), null, "text"], [row(1), [1, 2], row(2).map(x => x + 0.5)], [], { 0: row(2), 1: row(4), 2: row(6) });
  const [a, b, box] = [g(), g(), new Box(rarely(inner(round & 7), null, { bias: 1, values: row(2) }, { values: null, bias: 1 }, { values: row(3), bias: "x" }))];
  const m = [0, 1, 2].map(k => row(k + 1).map(x => x / 2));
  m[2] = rarely(m[2], m[0], m[1], m);
  if (late(round) && round % 50 === 0) scoped.set(rarely(row(round), null, [1]), rarely(2, 0.5, "1"));
  const square = k => new Grid([0, 1, 2, 3].map(i => row(i + k).slice(0, 4).map(x => x + 0.5)));
  const either = (k, turns) => rarely(turns ? new Turned(square(k)) : square(k), new Turned(new Turned(square(k))), { get: (i, j) => i - j, times: Grid.prototype.times }, new Grid(4, 4), new Turned(null));
  const [left, right, size] = [either(1, round % 3 === 1), either(2, round % 3 === 2), () => rarely(4, 0, 1, 5)];
  const spared = Object.assign(new Box(rarely(inner(3), null, { values: [], bias: 2 })), { spare: rarely(inner(5), null) });
  const cell = new Cell(inner(round & 3));
  out.push(
    steps(cell, rarely(new Cell(inner(1)), cell), n) + " " + descends(cell, rarely(new Cell(inner(1)), cell), n, inner(9)),
    attempt(() => left.times(right, size(), size(), size(), rarely(new Grid(4, 4), left, right, new Grid(4, 4, 4), new Grid(2, 9)))),
    attempt(() => nested(spared, rarely(from, [], "text"), size(), size(), rarely(new Box(null), spared), round % 5)),
    [counted(round, 1), counted(round), round & 1 ? counted(1, 2, 3) : counted(...from.slice(0, rarely(2, 0, 5))), late(round) ? counted() + counted("a", 0.5) : ""].join(),
    [rarely(0, 1, 28, 29, -2, 0.5), rarely(3, 0, 28, 99, -1)].map((x, i, both) => from.slice().splice(...both) + "|" + (c => (c.splice(both[0], both[1], ...both), c))(from.slice())).join(),
    new Uint32Array(rarely(from, [1, 2 ** 32 + 5, -1, 0.5, "7"], [, 1], [null])) + " " + new Int32Array(rarely(from, [2 ** 31, NaN, { valueOf: () => 4 }])),
    attempt(() => tables(a, from, rarely(Array(30).fill(0), a, a[0], from), n)),
    attempt(() => appends(b, from, rarely([], b, b[0], from), n)),
    attempt(() => box.sum(from, n, rarely(50, 500))),
    attempt(() => box.swaps(from, n, rarely(new Box(inner(1)), box), round % 20, rarely(inner(4), null))),
    attempt(() => box.counts(from, n, rarely(new Box(null), box))),
    attempt(() => flagged(from, n, round & 1, round & 1 ? rarely(inner(2), null) : null)),
    attempt(() => calls(from, n, new Box(inner(6)), hooks[round % (late(round) ? 8 : 5)])),
    attempt(() => scoped.sum(from, n, round % 40)),
    attempt(() => rows(m, n)),
  );
}
console.log(out.join("\n"));
