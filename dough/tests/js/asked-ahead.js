// What a copy asks before a loop. With DOUGH_PROFILE only the usual happens.
const isOdd = process.env.DOUGH_PROFILE === undefined;
const said = [];
const say = (name, f) => {
  try {
    said.push(name + " " + f());
  } catch (e) {
    said.push(name + " " + e.constructor.name);
  }
};
const both = (name, usual, ...odd) => {
  for (let i = 0; i < 300; i++) usual(i);
  for (const [k, f] of odd.entries()) if (isOdd) say(name + k, f), say(name + k + " again", () => usual(7));
};
const rows = (n, v) => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, k) => v + i + k));

function product(c, a, b, n) {
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) c[i][j] += a[i][k] * b[k][j];
  return c.map(r => (Array.isArray(r) ? r.map(x => (typeof x === "number" ? x : "row")).join() : r)).join(";");
}
both("product", () => product(rows(6, 0), rows(6, 1), rows(6, 2), 6),
  () => { const a = rows(4, 1); return product(a, a, a, 4); },
  () => { const c = rows(4, 1); c[2] = c[1]; return product(c, rows(4, 1), c, 4); },
  () => { const c = rows(4, 1); c[1] = c; return product(c, rows(4, 1), rows(4, 2), 4); },
  () => { const c = rows(4, 1), a = rows(4, 1); c[0] = a; return product(c, a, rows(4, 2), 4); },
  () => product(null, null, null, 0),
  () => product(rows(2, 0), rows(2, 0), rows(2, 0), 3));

function relink(m, n) {
  let s = 0;
  for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) { m[i][k] = m[0][(k + 1) % n]; s += typeof m[i][k] === "number" ? m[i][k] : 100; }
  return s;
}
both("relink", () => relink(rows(5, 1), 5), () => { const m = rows(3, 1); m[1] = m; m[0][2] = [7, 8, 9]; return relink(m, 3); });

function sieve(size, spoil) {
  let open = new Int32Array(size), left = new Int32Array(size);
  const table = new Int32Array(size * size).map((_, i) => i * 7), kept = new Int16Array(size * 40);
  function turn(from, then) {
    let count = 0;
    for (let k = 1; ; k++) {
      for (let w = from; w < size; w++) open[w] = left[w] = k + w;
      for (let w = from; w < size; w++)
        while (open[w] !== 0 && count < 150) {
          const low = open[w] & -open[w];
          left[w] ^= low;
          open[w] ^= low;
          for (let x = w; x < size; x++) open[x] &= ~table[w * size + x];
          if (k > 3 || low === 0) kept[count++] = low + then;
        }
      if (k === 5) return count + left[from] + kept[0];
    }
  }
  return [turn(0, 1), turn(1, spoil ? spoil(v => (open = v), v => (left = v), table, kept) : 2), turn(size, 1), turn(0, 1)].join();
}
both("sieve", i => sieve(4 + (i & 3)),
  () => sieve(5, setOpen => ({ valueOf: () => (setOpen(new Int32Array(5)), 1) })),
  () => sieve(5, (_, setLeft) => ({ valueOf: () => (setLeft([1, 2, 3, 4, 5]), 1) })),
  () => sieve(5, (_, __, table) => ({ valueOf: () => (table.buffer.detached || table.buffer.transfer(), 1) })),
  () => sieve(5, (_, __, ___, kept) => ({ valueOf: () => (kept.buffer.detached || kept.buffer.transfer(), 1) })),
  () => sieve(5, setOpen => (setOpen(null), 1)),
  () => sieve(5, setOpen => (setOpen(new Float64Array(2)), 1)));

function seldom(a, marks, n) {
  let s = 0;
  for (let r = 0; r < 3; r++) for (let i = 0; i < n; i++) if (a[i] > 2) s += marks.at[i] + marks.more;
  return s;
}
const marked = () => ({ at: new Float64Array(9).fill(0.5), more: 1 });
both("seldom", () => seldom([1, 2, 3, 4, 5, 6], marked(), 6),
  () => seldom([1, 2, 1], null, 3), () => seldom([1, 2, 1], { at: null }, 3), () => seldom([1, 2, 3], null, 3),
  () => seldom([3, 3], { at: [1, 2], get more() { this.at = [5, 6]; return 1; } }, 2));

function early(n) {
  function sum() { let s = 0; for (let r = 0; r < 4; r++) for (let i = 0; i < n; i++) s += late[i]; return s; }
  const first = n < 2 ? sum() : 0;
  const late = new Uint8Array(8).fill(3);
  return first + sum();
}
both("early", () => early(6), () => early(0), () => early(1));

let calls = 0;
const dot = (a, b, from) => { let s = 0; for (let i = from; i < from + 4; i++) s += a[i] * b[i]; return s; };
const bump = (a, b, from) => { let s = 0; for (let i = from; i < from + 4; i++) { a[i] += 1; s += b[i]; } return s; };
const note = (a, from) => { let s = 0; for (let i = from; i < from + 4; i++) { s += a[i]; if (i === 5) calls++; } return s; };
function inTurn(o, n) {
  let s = 0;
  for (let e = 0; e < n; e++) s += dot(o.a, o.b, e * 4) + bump(o.c, o.b, e * 4) + note(o.b, e * 4);
  return s + " " + o.c.join("") + " " + calls;
}
const three = b => ((calls = 0), { a: new Float64Array(16).fill(1.5), b, c: new Int32Array(16) });
both("inTurn", () => inTurn(three(Array.from({ length: 16 }, (_, i) => i)), 4),
  () => inTurn(three(Array.from({ length: 16 }, (_, i) => (i === 6 ? "x" : i))), 4),
  () => inTurn(three(Array.from({ length: 16 }, (_, i) => (i === 7 ? 0.5 : i))), 4),
  () => { const o = three([]); o.b = Array.from({ length: 16 }, (_, i) => (i === 6 ? { valueOf: () => (calls++, (o.a = new Float64Array(16).fill(2)), 1) } : i)); return inTurn(o, 4); },
  () => inTurn(three([1, 2, 3, 4, 5, 6, 7]), 4));

function drain(stack, seen, o) {
  let s = 0;
  for (let r = 0; r < 3; r++) {
    for (let i = 0; i < o.n; i++) stack.push(i);
    do s += stack.pop() + seen[0] + seen.length; while (stack.length > o.least);
  }
  return s;
}
both("drain", () => drain([], [1, 2], { n: 5, least: 0 }),
  () => { const a = [4]; return drain(a, a, { n: 3, least: 0 }); }, () => { const a = []; return drain(a, a, { n: 0, least: 0 }); },
  () => { const a = [1, 2, 3, 4, 5]; return drain(a, a, { n: 0, least: 1 }); });

function skips(starts, v) {
  let s = 0;
  for (let i = 0; i + 1 < starts.length; i++) { let t = 1; for (let k = starts[i]; k < starts[i + 1]; k++) t += v[k]; s += t * (i + 1); }
  return s;
}
both("skips", () => skips([0, 2, 4, 7, 9], new Int32Array(9).fill(2)),
  () => skips([0, 0, 0, 3, 3, 9], new Int32Array(9).fill(2)), () => skips([3, 3, 3], null), () => skips([0, 5, 2, 12], new Int32Array(9).fill(2)));

function flat(c, a, n) {
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) c[i * n + j] += a[i * n + k] * a[k * n + j];
  return Array.from(c).join();
}
const ramp = n => Float64Array.from({ length: n }, (_, i) => i / 4);
both("flat", () => flat(new Float64Array(25), ramp(25), 5),
  () => { const a = ramp(9); return flat(a, a, 3); },
  () => { const a = ramp(12); return flat(a.subarray(2, 11), a.subarray(0, 9), 3); },
  () => { const a = ramp(9); return flat(new Float32Array(a.buffer), a, 3); },
  () => flat(new Float64Array(5), ramp(9), 3), () => flat(new Float64Array(9), ramp(5), 3));

function least(set, cost, degree) {
  let v;
  for (const c of set) if (v === undefined || cost[c] / degree[c] < cost[v] / degree[v]) v = c;
  return v;
}
both("least", () => least(new Set([3, 1, 2, 0, 4]), ramp(5), [1, 2, 3, 4, 5]), () => least(new Set(), null, null), () => least(new Set([9, 1]), ramp(5), [1, 2]), () => least([2, 1, 0], [3, 2, 1], [1, 1, "1"]));

function paint(mask, to, side, by) {
  let sum = 0;
  for (let y = 0, i = 0; y < mask.size; y++) for (let x = 0; x < mask.size; x++, i++) to[(y * side + x + by) % to.length] += sum += mask.cells[i];
  return sum + " " + to.join();
}
const mask = size => ({ size, cells: new Float32Array(size * size).fill(0.5) });
both("paint", () => paint(mask(4), new Float32Array(20), 5, 3),
  () => paint(mask(3), new Float32Array(20), 5, 2 ** 31), () => paint(mask(3), new Float32Array(20), 5, 0.5), () => paint(mask(3), new Float32Array(20), 2 ** 40, -3),
  () => { const m = mask(3); return paint(m, new Float32Array(20), 5, { valueOf: () => ((m.size = 2), (m.cells = [9, 8, 7, 6]), 1) }); });

if (isOdd) console.log(said.join("\n"));
