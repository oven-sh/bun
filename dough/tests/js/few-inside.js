// Short lists of every length, however they come about, and what becomes of them.
const ways = ["l.slice()", "l.slice(1)", "l.slice(-3)", "l.slice(1, -1)", "l.slice(2, 100)", "l.slice(3, 1)", "[...l]", "[...l, ...l]", "[...l, i]", "[i, ...l]", "[...l, ...k, i]", "[...new Set(l)]", "[...m]", "[...m.keys()]", "[...m.values(), i]",
  "l.slice().reverse()", "l.reverse()", "l.slice().reverse().reverse()", "Array.from(l, v => v)", "fill([], l.length)", "fill([i], l.length)", "((a, ...r) => r)(...l)", "(([a, ...r]) => r)(l)", "l.concat()", "l.map(v => v)", "l.filter(v => v !== 1)"];
const afterwards = ["a", "(a.push(i), a)", "(a.push(i, i, i, i, i, i, i), a)", "(a.pop(), a)", "(a.unshift(i), a)", "(a.shift(), a)", "(a.length = 1, a.push(i), a)", "(a[7] = i, a)", "Object.freeze(a)", "a.sort()", "(a.splice(1, 1, i, i), a)", "a.fill(a.length)"];
const fill = (a, n) => { for (let k = 0; k < n; k++) a.push(k); return a; };
for (const way of ways) {
  let h = 0;
  for (const after of afterwards) {
    const run = new Function("l", "k", "m", "i", "fill", `const a = ${way}; return ${after};`), kept = [];
    for (let i = 0; i < 360; i++) {
      const n = i < 200 ? (way.length + after.length) % 9 : i % 9, l = Array.from({ length: n }, (_, k) => (k === 2 ? { toString: () => "o" + i } : k));
      if (i > 300 && n > 2) delete l[1];
      kept.push(run(l, ["x", "y"], new Map(Array.from(l, (v, k) => [k, v])), i, fill));
    }
    for (const a of kept) for (const c of a.length + ":" + Object.keys(a) + ":" + a) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  }
  console.log(way, h);
}
console.log([1, "s", null, undefined, {}, 1.5, -0, 2 ** 40, 2 ** 53, Infinity, NaN, true].map(v => { let yes = 0; for (let i = 0; i < 400; i++) yes += Number.isInteger(i & 1 ? v : i); return yes; }).join());
for (const to of ["0", "1", "i & 7", "n", "5", "q.length"]) {
  const run = new Function("q", "i", "n", `q.length = ${to}; for (let k = i % 9; k > 0; k--) q.push({ k }); return q.length;`), q = [];
  let sum = 0;
  for (let i = 0; i < 500; i++) sum += run(q, i, i % 11) + Object.keys(q).length;
  console.log(to, sum, JSON.stringify(q).length);
}
