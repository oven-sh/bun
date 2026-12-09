let seed = 11;
const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const show = v => (Object.is(v, -0) ? "-0" : typeof v === "symbol" ? "symbol" : typeof v === "object" && v !== null ? "object" : typeof v + " " + String(v));
const attempt = f => {
  try {
    return show(f());
  } catch (e) {
    return e.constructor.name;
  }
};

const adder = k => x => x + k;
let calls = 0;
const lists = [
  () => [x => x + 1, x => x * 2],
  () => [x => x / 2, x => -x, x => x & 3],
  () => [adder(1), adder(2), x => x * x],
  () => [x => x > 2, x => x + "", () => undefined, () => null],
  () => [x => (calls++, x), x => (calls += 2, x - 1)],
  () => [function (x) { return this === undefined ? x : -x; }, function (x) { "use strict"; return this === undefined ? x : -x; }],
  () => [(x, y) => (y === undefined ? x : y), (x, y, z) => (z === undefined ? 1 : 2)],
  () => [x => x + 1, x => x + 2, x => x + 3, x => x + 4, x => x + 5],
  () => [x => { if (x === 7.5) throw new RangeError("x"); return x; }, x => x],
  () => [x => x.a, x => x.b],
];
const strangers = [x => x - 100, adder(0.5), Math.abs, undefined, 3, class {}, function () { return arguments.length; }, new Proxy(x => x, {}), (x => x * 3).bind(null), async x => x, function* () {}];
const shapes = ["s += l[i % l.length](v[i & 15])", "s = l[i % l.length](v[i & 15])", "out[i & 7] = l[i % l.length](v[i & 15] / 2)", "if (l[i % l.length](v[i & 15])) s++", "s += o[names[i % names.length]](i / 4)", "{ const p = { a: i, b: v[i & 15] }; s += l[i % l.length](p) === p.a ? 1 : 0; }",
  "s += l[i % l.length](l[(i + 1) % l.length](i & 7))", "{ const f = l[i % l.length]; s += f(i & 3); if (i === 150) l[0] = l[1]; }", "try { s += l[i % l.length](v[i & 15]); } catch { s--; }"];
for (const [k, make] of lists.entries()) {
  for (const shape of shapes) {
    const run = new Function("l", "o", "names", "v", "out", "n", `let s = 0; for (let i = 0; i < n; i++) ${shape}; return s;`);
    const all = [];
    for (const stranger of [null, ...strangers]) {
      const [l, o, names, v, out] = [make(), {}, [], [], [0, 0, 0, 0, 0, 0, 0, 0]];
      for (let i = 0; i < 16; i++) v.push(i & 1 ? i : i / 4);
      const fill = () => l.forEach((f, i) => (o[(names[i] = "f" + i)] = f));
      fill();
      all.push(attempt(() => String(run(l, o, names, v, out, 300)).slice(-24)));
      if (stranger !== null) l[1] = stranger;
      v[5] = 7.5;
      fill();
      all.push(attempt(() => String(run(l, o, names, v, out, 200)).slice(-24)), out.map(show).join());
    }
    console.log(k, shape.slice(0, 30), calls, all.join(";"));
  }
}

const rope = (a, b) => a + b, one = {}, other = [], mark = Symbol();
const values = [0, -0, 1, 1.5, NaN, Infinity, 2 ** 31, undefined, null, true, false, "", "0", "1", "1.5", "ab", rope("a", "b"), "xab".slice(1), one, other, [1], { valueOf: () => 1 }, { toString: () => "ab" }, mark, 1n, 0n, show, new String("ab"), new Number(1)];
const sorts = [() => (next() < 0.3 ? undefined : Math.floor(next() * 3)), () => (next() < 0.3 ? null : Math.floor(next() * 4) / 2), () => (next() < 0.3 ? undefined : rope("a", "bc"[Math.floor(next() * 2)])), () => (next() < 0.3 ? null : next() < 0.5 ? one : other),
  () => (next() < 0.5 ? null : undefined), () => [null, undefined, one, NaN][Math.floor(next() * 3)], () => rope("k", String(Math.floor(next() * 3)))];
for (const test of ["x == y", "x != y", "x === y", "x !== y", "Object.is(x, y)", "x === x", "x == x", "x == y ? 1 : 2", "x != y && 3"]) {
  for (const sort of sorts) {
    let line = "";
    for (const late of values) {
      const run = new Function("l", "m", "out", `for (let i = 0; i < l.length; i++) { const x = l[i], y = m[i]; out[i] = ${test}; } return out.map(Number).join("");`);
      const [l, m] = [Array.from({ length: 60 }, sort), Array.from({ length: 60 }, sort)];
      for (let r = 0; r < 4; r++) run(l, m, Array(60).fill(0));
      values.forEach((v, i) => ((l[2 * i] = v), (m[2 * i] = late)));
      line += run(l, m, Array(60).fill(0)) + " ";
    }
    console.log(test, line);
  }
}

class Box {
  x = 0.1;
  y = 0.1;
}
const far = [x => x, x => x + 0.1, x => -x, x => x / 3, x => x * 0.5, x => x - 0.1];
const made = ["x / y", "x * 0.5", "x / 10", "Math.sqrt(x)", "x * 0.1 - x * 0.1", "-x / y", "x / 0", "0 / (x - x)", "x * 2147483648.5 * 2", "(x + y) / 2"];
const places = ["out[i] = R", "out[1] = R, s += out[1]", "box.x = R, s += box.x", "boxes[i & 7].y = R", "more.push(R)", "s += far[i % 6](R)", "s += give(x, y)", "out[i] *= R", "box.y += R", "wide.p9 = R, s += wide.p9", "set.add(R)", "s += out[R] === undefined ? 0 : 1"];
for (const what of made) {
  for (const place of places) {
    const give = new Function("x", "y", `return ${what};`);
    const run = new Function("l", "out", "box", "boxes", "more", "far", "give", "wide", "set", `let s = 0; for (let i = 0; i < l.length; i++) { const x = l[i], y = l[(i + 1) % l.length]; ${place.replace("R", what)}; } return s;`);
    const [l, out, box, boxes, more, wide, set] = [[], [], new Box(), Array.from({ length: 8 }, () => new Box()), [], {}, new Set()];
    for (let i = 0; i < 12; i++) wide["p" + i] = 0.1;
    for (let i = 0; i < 200; i++) l.push(i < 40 ? 7 + 4 * (i % 3) : 1 + Math.floor(next() * 12)), out.push(0.1);
    let s = 0;
    for (let r = 0; r < 5; r++) s += run(l, out, box, boxes, more, far, give, wide, set);
    const sum = all => all.reduce((a, v, i) => a + (Number.isFinite(v) ? v * (i % 7) : 1) + Number(Object.is(v, -0)) + Number(v === (v | 0)) + [1, 2, 3].indexOf(v), 0);
    console.log(what, place, show(s), sum(out), show(box.x), show(box.y), sum(boxes.map(b => b.y)), more.length, sum(more), show(wide.p9), set.size);
  }
}

class Row {
  constructor(make) {
    this.price = make();
    this.off = make();
    this.net = 0.1;
    this.at = { x: make(), y: make() };
  }
  total() {
    return this.price * 3;
  }
}
const numbers = [() => (next() < 0.5 ? Math.floor(next() * 90) : next() * 90), () => Math.floor(next() * 360) / 4, () => (next() < 0.9 ? Math.floor(next() * 90) : next()), () => (next() < 0.1 ? -0 : next() < 0.5 ? 2 ** 31 : 0.1)];
const loops = ["for (let i = 0; i < a.length; i++) s += a[i].price * 1.5", "for (const it of a) s += it.price - it.off", "for (const it of a) if (it.price > s) s = it.price", "for (const it of a) if (it.off < s || s === 0) s = it.off",
  "for (const it of a) { it.net = it.price - it.off; s += it.net; }", "for (const it of a) s += it.at.x + it.at.y", "for (const it of a) { it.at.x = it.price / 2; s -= it.at.x; }", "s = a.reduce((t, it) => t + it.price, 0)", "for (const it of a) s += it.total()",
  "let best = -1; for (const it of a) if (it.price > s) { s = it.price; best = it.at; } s += best === -1 ? 1 : 2", "let last = 0; for (let i = 0; i < a.length; i++) { s += last; last = a[i].off; }", "for (let i = 0; i < 100; i++) s += a[i]?.price ?? 0.5"];
const changes = [a => a, a => ((a.length = 10), a), a => ((a.length = 0), a), a => a.fill(3), a => ((a[70] = null), a), a => Object.freeze(a), a => (a.shift(), a.shift(), a), a => a.map(it => ({ ...it })), a => (a.forEach(it => delete it.off), a),
  a => ((a[50].price = "7"), a), a => ((a[60].at = 1), a), a => (delete a[40], a), a => a.slice(0, 63), a => ((a[90].price = undefined), a), a => ((a[1e6] = new Row(next)), (a.length = 150), a), a => (Object.defineProperty(a[30], "price", { get: () => 2.5 }), a)];
for (const loop of loops) {
  for (const make of numbers) {
    const all = [];
    for (const change of changes) {
      const run = new Function("a", `/* ${all.length} ${make} */ let s = 0; ${loop}; return s;`);
      const a = Array.from({ length: 130 }, () => new Row(make)), b = a.slice();
      for (let r = 0; r < 4; r++) run(a);
      const changed = change(a);
      all.push(attempt(() => run(changed)), attempt(() => run(b)), attempt(() => run(b)));
    }
    console.log(loop.slice(0, 50), all.join());
  }
}

const eight = [x => x + 1, x => x * 2, x => x - 0.5, x => -x, x => x / 4, x => x & 7, x => x % 3, x => x * x, x => x + 9];
for (const n of [5, 6, 8, 9]) {
  const l = eight.slice(0, n), run = new Function("l", `/* ${n} */ let s = 0; for (let i = 0; i < 400; i++) s += l[i % l.length](i / 2); return s;`);
  const same = [adder(1), adder(2), adder(3), eight[1]], all = [run(l), run(l), run(l)];
  l[n - 1] = x => x + 100;
  console.log(n, all.join(), run(l), run(same), run(same), run(l));
}

const firsts = ["undefined", "null", "0", "Infinity", "-Infinity", "''", "NaN", "-0", "l[0]"];
const rounds = ["if (b == null || x > b) b = x", "if (!b || x < b) b = x", "if (b !== undefined) s += x - b; b = x", "b = Math.max(b ?? x, x)", "b = b === null ? x : b + x", "if (x > 40) b = x; s += b ?? 1", "if (i === 3) continue; b = (b ?? 0) + x",
  "if (i === 0) continue; b = x", "b = x; if (x === 7) break", "try { b = b + x.y.z; } catch { b = x; }", "s += c ?? 2; c = b; b = x", "for (let k = 0; k < 2; k++) b = (b || 1) * 0.5 + x", "b ??= x; s += b", "if (st.lo === null || x < st.lo) st.lo = x; s += st.lo",
  "b = Math.min(1e6, Math.max(-3, x)) + (b || 0)", "s = Math.min(0, x) + Math.max(-0, x); out.push(Math.min(0, x), Math.max(0, x), Math.min(-0, x), Math.max(x, -0), Math.min(x, 2.5), Math.max(NaN, x), Math.min(x, Infinity))"];
const heads = ["for (let i = 0; i < l.length; i++) { const x = l[i];", "let i = -1; for (const x of l) { i++;", "let i = -1; while (++i < l.length) { const x = l[i];", "let i = 0; if (l.length) do { const x = l[i];"];
const lates = [[], [5], [undefined, 1], [null, 2.5], ["4", 1, 2], [-0, 0, -0], [NaN, 1], [7], [1n], [{ valueOf: () => 3 }, 2], [1, 2, "x"], [2 ** 31, -(2 ** 31), 0.5]];
for (const round of rounds) {
  for (const head of heads) {
    const all = [];
    for (const first of firsts) {
      for (const make of numbers.slice(0, 2)) {
        const run = new Function("l", "out", `/* ${all.length} */ let b = ${first}, c = null, s = 0; const st = { lo: ${first} }; ${head} ${round}; } ${head.includes("do") ? "while (++i < l.length);" : ""} return [b, c, s, st.lo];`);
        const l = Array.from({ length: 40 }, make), shown = given => attempt(() => { const out = []; return run(given, out).concat(out.slice(-14)).map(show).join(" "); });
        for (let r = 0; r < 6; r++) run(l, []);
        all.push(shown(l), ...lates.map(shown), shown(l));
      }
    }
    let sum = 0;
    for (const c of all.join()) sum = (sum * 31 + c.charCodeAt(0)) | 0;
    console.log(round.slice(0, 40), head.slice(0, 20), sum, all[0], all[3], all.at(-2));
  }
}

const wraps = ["{ x: A, y: B, z: C }", "[A, B, C]", "{ x: A, y: { y: B }, z: [C] }", "new Trio(A, B, C)", "{ x: A, y: B, z: C, p3: A, p4: B, p5: C, p6: A, p7: B, p8: C, p9: A }"];
const sinks = ["all.push(W)", "all[i] = W", "keep(W)", "box.it = W, all.push(box.it)", "all.push(W, W)", "all.unshift(W)", "set.add(W)", "far[i % 6](W)", "all.push(pass(W))"];
class Trio {
  constructor(x, y, z) {
    this.x = x;
    this.y = y;
    this.z = z;
  }
}
for (const wrap of wraps) {
  const sums = [];
  for (const sink of sinks) {
    for (const by of [0.5, 0.37, 0.25]) {
      const [all, set] = [[], new Set()], keep = v => void all.push(v), total = v => (typeof v === "number" ? v : Object.values(v).reduce((s, it) => s + total(it), 0));
      const what = sink.replaceAll("W", wrap.replaceAll("A", "i * by").replaceAll("B", "(i + 1) * by").replaceAll("C", "(i & 1 ? i : i + by)"));
      const run = new Function("all", "set", "keep", "box", "far", "pass", "Trio", "by", `/* ${by} */ for (let i = 0; i < 700; i++) ${what};`);
      run(all, set, keep, { it: null }, Array.from({ length: 6 }, (_, k) => new Function("keep", `return v => keep(v, ${k});`)(keep)), v => v, Trio, by);
      sums.push(total(all) + total([...set]));
    }
  }
  console.log(wrap, sums.join());
}

const signs = ["x < 0 ? -x : x", "(x < 0 && (x = -x), x)", "x >= 0 ? x : -x", "x > 0 ? x : -x", "x <= 0 ? -x : x", "x < 1 ? -x : x", "x < 0 ? -y : x", "x % 1", "x % 2", "x % 64", "x % 1024 === 0", "1 / (x % 4)", "x % 2 ** 40", "x % -2", "x % 0.5", "(x % 8) + 1", "x | 0", "x & 255",
  "x >>> 0", "~~x", "x ? x / 2 : 0", "y ? x / y : 7", "!x", "x || y", "x && y"];
const edges = [0, -0, 1, -1, -2, 2 ** 31, -(2 ** 31), 2 ** 31 - 1, 0.5, -0.5, -64, 1e300, -1e300, 2 ** 53, -(2 ** 53), 2 ** 63, 5e-324, -5e-324, NaN, Infinity, -Infinity, undefined, null, "3", "", true, 2n];
for (const sign of signs) {
  const all = [];
  for (const make of [() => Math.floor(next() * 200) - 100, () => next() * 200 - 100, () => next() * 50, ...numbers]) {
    for (const form of ["out[i] = E", "if (T) x = -x; out[i] = x"]) {
      const run = new Function("l", "out", `/* ${all.length} */ for (let i = 0; i < l.length; i++) { let x = l[i]; const y = l[(i + 1) % l.length]; ${form.replace("E", sign).replace("T", sign.split(" ? ")[0])}; } return out;`);
      const l = Array.from({ length: 90 }, make), shown = given => attempt(() => run(given, given.map(() => 0)).map(show).join());
      for (let r = 0; r < 5; r++) run(l, l.slice());
      all.push(shown(l), ...edges.map(edge => shown([edge, 3, edge, -2.5])), shown(edges.slice(0, 21)));
    }
  }
  let sum = 0;
  for (const c of all.join()) sum = (sum * 31 + c.charCodeAt(0)) | 0;
  console.log(sign, sum, all.at(-1).slice(0, 80));
}
