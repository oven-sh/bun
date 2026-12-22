// STATISTIC: IndexedStoresCompiledAsAppends = 0
"use strict";
function f(t) {
  const a = [];
  for (let i = 0; i < 40; i++) {
    a[i] = i * 0.5 + t;
    a[i] = a[i] + 1.5;
  }
  return a.length + "|" + a.join();
}
const n = +process.argv[2] || 3;
let all = "";
for (let t = 0; t < n; t++) all = f(t);
console.log(all);
