function run(s, list, n) {
  let h = -1,
    g = 0,
    k = 1;
  for (let i1_51_1 = 0; i1_51_1 < 3; i1_51_1++) {
    k = k + "" === "7" ? 0 : k + list.length;
  }
  return [h, g, k].map(x => (Object.is(x, -0) ? "-0" : String(x))).join(" ");
}
globalThis.kept = run;
for (const [s, list, n] of [
  ["abcdefghij", [1, 2, 3, 4], 3],
  ["", [], 0],
  ["\uffff\uffff\uffffz", [2147483647, -2147483648, 0.5], 2],
  ["a\ud83d\ude00b", [1e15, -0, NaN, 4294967295, 7], 4],
])
  console.log(run(s, list, n));
