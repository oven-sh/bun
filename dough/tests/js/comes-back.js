// A branch that has never been taken leads back to where an object is read twice.
function make(usual, rare) {
  return new Function("every", "n", `let sum = 0; const usual = ${usual};
    for (let i = 0; i < n; i++) { const o = i % every === every - 1 ? ${rare} : usual; sum += o.a + (o.b ?? 100); }
    return sum;`);
}
for (const [usual, rare] of [["{ a: 1, b: 2 }", "{ a: 1 }"], ["{ a: 1, b: 2 }", "{ c: 1, a: 1 }"], ["{ c: 0, a: 1, d: 0, e: 0, f: 0, b: 2 }", "{ c: 0, a: 1 }"], ["{ a: 1, b: 2 }", "{ a: 5, b: 7 }"]]) {
  for (const [calls, rounds] of [[100, 100], [30, 100], [300, 30], [10, 1000], [0, 0]]) {
    const f = make(usual, rare);
    for (let k = 0; k < calls; k++) f(1e9, rounds);
    console.log(calls, rounds, f(1000, 20000), f(1000, 20000), f(10, 2000));
  }
}
