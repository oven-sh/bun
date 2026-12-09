// Products with numbers next to a power of two.
for (const by of [3, 5, 7, 9, 15, 17, 31, 33, 63, 65, 127, 255, 257, 65535, 65537, 0x3fffffff, 0x40000001, 0x7fffffff, 6, 10, 1, 0, -1, -3, -31]) {
  const ways = [`Math.imul(h, ${by}) + c`, `c + Math.imul(${by}, h)`, `Math.imul(h, ${by}) ^ c`, `Math.imul(h, ${by}) + 7`, `Math.imul(h, ${by}) + h`, `Math.imul(h, ${by}) + Math.imul(c, ${by})`, `h * ${by} + c`, `(i & 255) * ${by} + (h & 15)`];
  console.log(by, ways.map(way => new Function("n", `let h = 1; for (let i = 0; i < n; i++) { const c = (i * 7) & 127; h = (${way}) | 0; } return h;`)(3000)).join());
}
for (let by = 0; by < 34; by++) {
  const ways = [`(h << ${by}) - h + c`, `(h << ${by}) + h + c`, `c + ((h << ${by}) - h)`, `h - (h << ${by}) + c`, `(h << ${by}) - c + h`, `((h << ${by}) - h) ^ c`, `(t = h << ${by}) - h + (t ^ c)`, `h + (h << ${by}) + 5`];
  console.log(by, ways.map(way => new Function("n", `let h = 1, t; for (let i = 0; i < n; i++) { const c = (i * 7) & 127; h = (${way}) | 0; } return h;`)(3000)).join());
}
