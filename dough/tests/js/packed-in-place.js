// Lists of numbers that are computed with may be held in another way from any call on. Nobody can tell.
let serial = 0;
const hash = s => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
const show = v => { try { return JSON.stringify(v, (_, x) => (x === undefined ? "u" : Object.is(x, -0) ? "-0" : typeof x === "number" && !isFinite(x) ? "" + x : x)); } catch (e) { return e.name; } };
const maker = () => new Function("n", `/* ${"-".repeat(++serial)} */ const a = new Array(n); for (let i = 0; i < n; i++) a[i] = i & 1 ? i : i + 0.5; return a;`);
const user = () => new Function("a", `/* ${"-".repeat(++serial)} */ let s = 0; for (let r = 0; r < 40; r++) for (let i = 0; i < a.length; i++) s += a[i] * 0.5; return s;`);

const inTheMiddle = [
  "a.forEach((x, i) => { use(i); out.push(x); })", "out.push(a.map((x, i) => (use(i), x * 2)))", "out.push(a.filter((x, i) => (use(i), x > 2)))",
  "out.push(a.reduce((s, x, i) => (use(i), s + x), ''))", "out.push(a.reduceRight((s, x, i) => (use(i), s + x), ''))", "out.push(a.some((x, i) => (use(i), x > 6)))",
  "out.push(a.every((x, i) => (use(i), x < 6)))", "out.push(a.find((x, i) => (use(i), x > 5)))", "out.push(a.findIndex((x, i) => (use(i), x > 5)))",
  "out.push(a.findLast((x, i) => (use(i), x < 1)))", "out.push(a.findLastIndex((x, i) => (use(i), x < 1)))", "let k = 0; a.sort((x, y) => (use(k++), y - x))",
  "let k = 0; out.push(a.toSorted((x, y) => (use(k++), y - x)))", "out.push(a.flatMap((x, i) => (use(i), [x, x])))", "out.push(Array.from(a, (x, i) => (use(i), x + 1)))",
  "out.push(JSON.stringify(a, (k, x) => (use(+k), x)))", "let k = 0; for (const x of a) use(k++), out.push(x)", "for (const k in a) use(+k), out.push(a[k])",
  "for (const [i, x] of a.entries()) use(i), out.push(x)", "for (const i of a.keys()) use(i), out.push(i)", "const it = a.values(); it.next(); use(2); out.push([...it])",
  "const [p, q = 1, [r] = [0]] = [a[0], use(2), a]; out.push(p, q, r)", "const [p, , { [use(2)]: q }, ...rest] = a; out.push(p, q, rest)",
  "out.push(a.slice(at(2)))", "out.push(a.slice(1, at(5)))", "out.push(a.splice(at(2), 2, 'x'))", "out.push(a.splice(1, at(2)))", "a.fill(0.25, at(2))", "a.fill('f', 1, at(3))",
  "a.copyWithin(at(0), 3)", "a.copyWithin(0, 3, at(6))", "out.push(a.indexOf(3, at(1)))", "out.push(a.lastIndexOf(3, at(6)))", "out.push(a.includes(4.5, at(1)))",
  "out.push(a.at(at(2)))", "out.push(a.with(at(2), 9))", "out.push(a.toSpliced(at(2), 1, 7))", "a.length = at(3)", "a.length = at(12)", "out.push(a.flat(at(1)))",
  "out.push(a.join({ toString: () => (use(2), '-') }))", "out.push(a.concat({ get [Symbol.isConcatSpreadable]() { use(2); } }, a))", "out.push(a[{ toString: () => (use(2), '3') }])",
  "a[{ toString: () => (use(2), '3') }] = 'v'", "a[1] = (use(2), 'v')", "a[1] += (use(2), 1)", "a[a.length] = (use(2), 1.5)", "a.push((use(2), 1.5), 'p')", "a.unshift((use(2), 1.5))",
  "const t = new Float32Array(12); t.set(a, at(2)); out.push([...t])", "out.push([...Float64Array.from(a, (x, i) => (use(i), x))])", "out.push(Math.max(...a, use(2) ?? 0, ...a))",
  "out.push(((...r) => (use(2), r)).apply(null, a))", "out.push(Reflect.apply(function () { use(2); return [...arguments]; }, null, a))", "out.push(Object.assign({ set 1(v) { use(2); } }, a))",
  "out.push({ ...a, [use(2)]: 1, ...a })", "out.push([...new Set(a)], use(2), [...new Set(a)])", "out.push(Object.groupBy(a, (x, i) => (use(i), x | 0) & 1))",
  "out.push([...Map.groupBy(a, (x, i) => (use(i), x | 0) & 1)])", "out.push(a.toLocaleString === undefined, use(2), a.toString())", "Object.defineProperty(a, 1, { get value() { use(2); return 'd'; } })",
  "out.push(String.raw({ raw: a }, { toString: () => (use(2), '|') }))", "out.push([...(function* () { yield* a; })()].length, use(2))", "const g = (function* () { yield* a; })(); g.next(); use(2); out.push([...g])",
  "out.push(a.values().map((x, i) => (use(i), x)).toArray())", "out.push(new Proxy(a, { get: (t, k) => (use(2), t[k]) }).slice(1))", "out.push([a, a].flatMap((x, i) => (use(i + 1), x)))",
];
for (const what of inTheMiddle) {
  const [make, sum, all] = [maker(), user(), []];
  const run = new Function("a", "use", "at", `/* ${"-".repeat(++serial)} */ const out = []; ${what}; return out;`);
  for (let r = 0; r < 12; r++) {
    const a = make(8), use = i => void (i === 2 && r > 2 && all.push(sum(a))), at = n => ({ valueOf: () => (use(2), n) });
    try { all.push(show(run(a, use, at))); } catch (e) { all.push(e.name); }
    all.push(show(a), a.length, sum(a));
  }
  console.log(what, hash(all.join()));
}

for (const size of [4, 9, 70]) {
  const rows = new Function("n", `/* ${"-".repeat(++serial)} */ return Array.from({ length: n }, () => new Array(n).fill(0));`), all = [];
  const solve = new Function("A", "n", `/* ${"-".repeat(++serial)} */
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]];
      for (let r = c + 1; r < n; r++) { const row = A[r], f = row[c] / A[c][c]; if (f !== 0) for (let k = c; k < n; k++) row[k] -= f * A[c][k]; }
    }
    return A[n - 1][n - 1];`);
  for (let turn = 0; turn < 12; turn++) {
    const A = rows(size);
    for (let r = 0; r < 4; r++) {
      for (const row of A) row.fill(0);
      for (let i = 0; i < size; i++) (A[i][i] += 2 + r), (A[i][(i * 7 + 1) % size] -= 0.75), (A[(i + 1) % size][i] += 1);
      if (turn === 9 && r === 2) A[1] = [...A[1]];
      if (turn === 10 && r === 1) A[2][1] = "3";
      all.push(solve(A, size));
    }
    all.push(show(A));
  }
  console.log("rows", size, hash(all.join()));
}

const fixed = new Array(6).fill(0.5);
let total = 0;
for (let r = 0; r < 3000; r++) {
  for (let i = 0; i < fixed.length; i++) total += fixed[i] *= 1.0001;
  if (r === 2000) fixed[3] = "2";
}
console.log(total, show(fixed));

const afterwards = [
  "a[2] = 'x'", "a[2] = {}", "a[2] = undefined", "a[2] = NaN", "a[2] = -0", "a[2] = 2 ** 31", "a[8] = 1", "a[9] = 1", "a[500] = 1", "a[-1] = 1", "a.x = 1", "delete a[2]", "delete a[7]", "a.length = 2", "a.length = 0",
  "a.length = 10", "a.length = 10; a[8] = 1.5; a[9] = 2", "a.length = 10; a[9] = 2", "a.push(1)", "a.push('s')", "a.pop()", "a.shift()", "a.unshift(0.5)", "a.reverse()", "a.sort()", "a.fill(1)", "a.fill(null)",
  "Object.freeze(a); a[1] = 9", "Object.seal(a); a[1] = 9; a[8] = 1", "Object.preventExtensions(a); a[8] = 1",
  "Object.defineProperty(a, 2, { get: () => 4 })", "Object.defineProperty(a, 2, { writable: false }); a[2] = 1", "Object.defineProperty(a, 'length', { writable: false }); a[8] = 1",
  "a = a.slice()", "a = a.slice(2); a[0] = 't'", "a = a.concat(a)", "a = a.concat([1, 'c'])", "a = a.toReversed()", "a = a.with(1, 0.75)", "a = [...a]", "a = structuredClone(a)", "a = Array.from(a)", "a = [1, 2.5, 3, 4]",
  "a = new Float64Array(a)", "a = 'text'", "a = { length: 2, 0: 1, 1: 2.5 }", "a = other(8)", "a = other(8); a[3] = 'o'", "a = make(5)", "a = new Array(8)", "a = new Array(8).fill(0)", "a = make(8); delete a[4]",
  "[a[0], a[1]] = [a[1], a[0]]", "a[0]++", "a[1] **= 40", "a[1] |= 0", "a[a[1]] = a[a[3]]", "out = [Object.keys(a), 3 in a, 8 in a, a.hasOwnProperty(7), Object.getOwnPropertyDescriptor(a, 1), Array.isArray(a)]",
  "out = [a.indexOf(3), a.includes(0.5), a.join(), a.at(-1), Object.is(a[1], 1), a[1] === 1, typeof a[1], a[1] + '', new Map([[1, 'm']]).get(a[1]), [7, 8, 9][a[1]], a[8], a[-1], a[1.5], a['1']]",
  // From here on a hole may show what is above it.
  "Object.create(a)[1] = 5", "Object.setPrototypeOf(a, { 8: 1, length: 3 })", "Array.prototype[8] = 0.125",
];
for (const what of afterwards) {
  const [make, other, all] = [maker(), maker(), []];
  const change = new Function("a", "make", "other", `/* ${"-".repeat(++serial)} */ let out; ${what}; return [a, out];`);
  const ways = ["s += a[i] * 0.5;", "a[i] = a[i] * 0.5 + 0.25; s += a[i];", "s += a[i] * 0.5; a[i] = a[0];", "s += a[i + 1] * 0.5 || 0;"].map(way =>
    new Function("a", `/* ${"-".repeat(++serial)} */ let s = 0; for (let r = 0; r < 6; r++) for (let i = 0; i < a.length; i++) { ${way} } return s;`));
  const kept = Array.from({ length: 4 }, () => make(8));
  for (let r = 0; r < 16; r++) {
    let [a, out] = [kept[r & 3]];
    if (r === 9 || r === 14) [a, out] = change(a, make, other);
    all.push(show(out), ...ways.map(way => way(a)), show(a), a.length);
  }
  console.log(what, hash(all.join()));
}
