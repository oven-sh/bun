// One list under two names: tested for boxed storage that admits int32s under the one, converted to doubles under the other. Red under --aot-harden=proof-checks before the fix.
function show(v) {
  return JSON.stringify(v, (k, x) =>
    x === undefined ? "undef" : typeof x === "number" && !Number.isFinite(x) ? String(x) : Object.is(x, -0) ? "-0" : x,
  );
}
const rows = [
  () => [1, 5],
  () => JSON.parse("[1,3,4,5]"),
  () => JSON.parse("[1.5,5]"),
  () => [1, 2, 3, 4, 5, 6, 7],
  () => [0.5, 1.5, 2.5],
  () => Object.freeze([1, 5]),
  () => ["a", "b"],
  () => [],
  () => [1, , 3, 4],
  () => JSON.parse("[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18]"),
  () => new Array(8).fill(0),
  () => Array.from({ length: 9 }, (_, x) => x),
  () => [3, 1, 2].concat([7, 8]),
  () => [1, 2, 3].map(x => x * 2),
];
function f(a, b, c, g, o, n, k, w) {
  let s = 0,
    x = 0;
  const i = 1;
  for (let j = k; j < n; j++) {
    b[j - 1] = b[j + 1];
    if (b[j] === a[0]) s++;
    if (a[j + 1] > 2) a[j + 1] = c[j >> 1];
  }
  return [s, x];
}
for (let x = 0; x < rows.length; x++)
  for (const k of [0, 1, 2])
    for (const n of [4, 3, 12, 20])
      for (const al of [1, 0, 2])
        for (const w of ["t", 1]) {
          const A = rows[x](),
            B = al === 1 ? A : rows[x](),
            C = al ? A : B;
          let r;
          try {
            r = f(A, B, C, [A, B, C], { l: A, m: B }, n, k, w);
          } catch (e) {
            r = e.name;
          }
          console.log(x, k, n, al, String(w), show(r), show(A), al === 1 ? "" : show(B));
        }
