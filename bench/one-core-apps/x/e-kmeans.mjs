import { rand, pick, file, vocabulary, start, done } from "../h.mjs";
const points = Array.from({ length: 30000 }, () => Array.from({ length: 8 }, () => rand(1000) / 10));
const dist = (a, b) => a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0); start(); let centers = points.slice(0, 24).map(p => [...p]);
for (let r = 0; r < 50; r++) { const groups = centers.map(() => []);
  for (const p of points) { const d = centers.map(c => dist(p, c)); groups[d.indexOf(Math.min(...d))].push(p); }
  centers = groups.map(g => g[0].map((_, k) => g.reduce((s, p) => s + p[k], 0) / g.length)); } done(centers.flat().reduce((a, b) => a + b).toFixed(3));
if (process.argv.length > 9) console.log(points, dist, centers);
