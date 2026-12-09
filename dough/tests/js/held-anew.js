function f(every, n) {
  let sum = 0;
  const once = { h1: 1, h2: 2, h3: 3, h4: 4, h5: 5, h6: 6, h7: 7, h8: 8, h9: 9 };
  for (let i = 0; i < n; i++) {
    const o = i % every === every - 1 ? { h1: 1, h2: 2, h3: 0 } : once;
    sum += o.h3 + (o.h9 ?? 100);
  }
  const rare = Math.floor(n / every);
  return sum - (rare * 100 + (n - rare) * 12);
}
for (let k = 0; k < 100; k++) f(1e9, 100);
console.log(f(1000, 20000), f(1000, 20000), f(10, 2000));
